const MAX_PIONEERS = 5;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

const memoryStore = new Map();

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...CORS_HEADERS,
    },
  });
}

function getKV(env) {
  return env?.KV || env?.PIONEERS_KV || env?.DARKWEB_KV || null;
}

async function kvGet(env, key) {
  const kv = getKV(env);
  if (kv) {
    return await kv.get(key, { type: "json" });
  }
  return memoryStore.get(key) || null;
}

async function kvPut(env, key, value) {
  const kv = getKV(env);
  if (kv) {
    await kv.put(key, JSON.stringify(value));
    return;
  }
  memoryStore.set(key, value);
}

async function countUniqueUids(env) {
  const kv = getKV(env);
  if (!kv || typeof kv.list !== "function") {
    const uids = [];
    for (const key of memoryStore.keys()) {
      if (key.startsWith("uid:")) {
        uids.push(key.slice(4));
      }
    }
    const unique = [...new Set(uids)];
    return { count: unique.length, max: MAX_PIONEERS, completed: unique.length >= MAX_PIONEERS, uids: unique };
  }

  const uids = [];
  let cursor = undefined;
  do {
    const page = await kv.list({ prefix: "uid:", cursor });
    for (const item of page.keys || []) {
      uids.push(item.name.slice(4));
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);

  const unique = [...new Set(uids)];
  return {
    count: unique.length,
    max: MAX_PIONEERS,
    completed: unique.length >= MAX_PIONEERS,
    uids: unique,
  };
}

function renderHtml(env) {
  const appName = env?.APP_NAME || "DARKWEB CLUB • TESTNET";
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${appName}</title>
  <script src="https://sdk.minepi.com/pi-sdk.js"></script>
  <style>
    :root {
      --bg: #071412;
      --panel: #0e2420;
      --panel-2: #14332d;
      --border: #23544a;
      --text: #ecfdf5;
      --muted: #86b3a8;
      --emerald: #10b981;
      --copper: #d97706;
      --danger: #ef4444;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      font-family: "Segoe UI", system-ui, -apple-system, sans-serif;
      color: var(--text);
      background:
        radial-gradient(circle at 15% 10%, rgba(16, 185, 129, 0.22), transparent 40%),
        radial-gradient(circle at 85% 90%, rgba(217, 119, 6, 0.20), transparent 42%),
        var(--bg);
      padding: 20px;
    }
    .shell {
      max-width: 680px;
      margin: 0 auto;
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 22px;
      overflow: hidden;
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.45);
    }
    .hero {
      padding: 22px 24px;
      background: linear-gradient(135deg, #0b2c26 0%, #1c2419 100%);
      border-bottom: 1px solid var(--border);
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
    }
    .badge {
      padding: 6px 12px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 700;
      background: rgba(217, 119, 6, 0.18);
      color: #fbbf24;
      border: 1px solid rgba(251, 191, 36, 0.35);
    }
    h1 { margin: 0; font-size: 20px; letter-spacing: 0.4px; }
    .sub { color: var(--muted); font-size: 13px; margin-top: 4px; }
    .content { padding: 22px 24px; }
    .grid-actions {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px;
    }
    @media (max-width: 560px) {
      .grid-actions { grid-template-columns: 1fr; }
    }
    button {
      width: 100%;
      padding: 15px 16px;
      border-radius: 14px;
      border: 0;
      font-size: 15px;
      font-weight: 800;
      cursor: pointer;
      transition: transform 0.12s ease, opacity 0.12s ease;
    }
    button:active { transform: scale(0.98); }
    .connect-btn {
      background: linear-gradient(135deg, #10b981, #059669);
      color: #04130e;
    }
    .pay-btn {
      background: linear-gradient(135deg, #f59e0b, #b45309);
      color: #160d02;
    }
    .stats {
      margin-top: 16px;
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px;
    }
    .stat-card {
      background: var(--panel-2);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 14px;
    }
    .stat-label { font-size: 12px; color: var(--muted); }
    .stat-val { font-size: 15px; font-weight: 700; margin-top: 6px; word-break: break-all; }
    .console {
      margin-top: 16px;
      background: #040d0b;
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 14px;
    }
    pre {
      margin: 0;
      font-size: 12.5px;
      line-height: 1.55;
      color: #a7f3d0;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .footer-links {
      margin-top: 18px;
      padding-top: 14px;
      border-top: 1px solid rgba(35, 84, 74, 0.55);
      display: flex;
      gap: 14px;
      flex-wrap: wrap;
      font-size: 13px;
    }
    .footer-links a { color: #34d399; text-decoration: none; }
    .err { color: #fca5a5; }
  </style>
</head>
<body>
  <div class="shell">
    <div class="hero">
      <div>
        <h1>${appName}</h1>
        <div class="sub">بوابة اختبار مستقلة • ربط UID ودفع Testnet</div>
      </div>
      <div class="badge" id="counterBadge">الروّاد: ... / 5</div>
    </div>

    <div class="content">
      <div class="grid-actions">
        <button class="connect-btn" id="connectWalletBtn" type="button">ربط المحفظة وتسجيل UID</button>
        <button class="pay-btn" id="payTestBtn" type="button">إرسال 0.01 Test-Pi</button>
      </div>

      <div class="stats">
        <div class="stat-card">
          <div class="stat-label">حالة الحساب</div>
          <div class="stat-val" id="accountStatus">غير مربوط</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">آخر عملية دفع</div>
          <div class="stat-val" id="paymentStatus">لا يوجد بعد</div>
        </div>
      </div>

      <div class="console">
        <pre id="debugLog">بانتظار ضغط ربط المحفظة داخل Pi Browser...</pre>
      </div>

      <div class="footer-links">
        <a href="/validation-key.txt" target="_blank">validation-key.txt</a>
        <a href="/privacy" target="_blank">الخصوصية</a>
        <a href="/terms" target="_blank">الشروط</a>
        <a href="/pioneers-status" target="_blank">حالة الروّاد JSON</a>
      </div>
    </div>
  </div>

  <script>
    let authSession = null;
    let sdkInitialized = false;

    const badgeEl = document.getElementById("counterBadge");
    const accountEl = document.getElementById("accountStatus");
    const paymentEl = document.getElementById("paymentStatus");
    const logEl = document.getElementById("debugLog");

    function writeLog(payload) {
      logEl.textContent = typeof payload === "string"
        ? payload
        : JSON.stringify(payload, null, 2);
    }

    function ensurePiSdk() {
      const Pi = window.Pi;
      if (!Pi) {
        throw new Error("window.Pi غير متوفر. افتح الرابط داخل Pi Browser.");
      }
      if (!sdkInitialized) {
        try {
          Pi.init({ version: "2.0" });
        } catch (_) {
          Pi.init({ version: "2.0", sandbox: true });
        }
        sdkInitialized = true;
      }
      return Pi;
    }

    async function loadCounter() {
      try {
        const res = await fetch("/pioneers-status", { cache: "no-store" });
        const data = await res.json();
        badgeEl.textContent = "الروّاد: " + data.count + " / " + data.max;
      } catch (_) {
        badgeEl.textContent = "الروّاد: تعذر القراءة";
      }
    }

    async function handleIncompletePayment(payment) {
      const paymentId = payment?.identifier;
      if (!paymentId) return;
      writeLog({ notice: "معالجة دفعة سابقة معلقة", paymentId });
      try {
        const res = await fetch("/api/payments/incomplete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ paymentId }),
        });
        const data = await res.json();
        paymentEl.textContent = res.ok ? "عولجت المعلقة، أعد الدفع" : "تعذرت معالجة المعلقة";
        writeLog({ step: "incomplete", status: res.status, data });
      } catch (err) {
        writeLog({ step: "incomplete", error: err?.message || String(err) });
      }
    }

    async function connectWallet() {
      try {
        const Pi = ensurePiSdk();
        writeLog("جاري طلب صلاحيات الحساب والمحفظة من Pi...");

        const auth = await Pi.authenticate(["username", "payments"], handleIncompletePayment);
        authSession = auth;

        const uid = auth?.user?.uid || "";
        const username = auth?.user?.username || "";
        if (!uid) throw new Error("لم يتم استلام UID من Pi.");

        const res = await fetch("/api/register-uid", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ uid, username }),
        });
        const saved = await res.json();
        if (!res.ok || !saved.ok) {
          throw new Error(saved.error || "فشل حفظ UID في الخادم.");
        }

        accountEl.textContent = "@" + username + " (" + uid.slice(0, 8) + "...)";
        writeLog({ ok: true, step: "uid_registered", saved });
        await loadCounter();
      } catch (err) {
        accountEl.textContent = "فشل الربط";
        writeLog({ error: err?.message || String(err) });
      }
    }

    async function payTestPi() {
      try {
        const Pi = ensurePiSdk();
        if (!authSession?.user?.uid) {
          await connectWallet();
          if (!authSession?.user?.uid) return;
        }

        paymentEl.textContent = "قيد الفتح...";
        writeLog("جاري فتح نافذة الدفع 0.01 Test-Pi...");

        await Pi.createPayment(
          {
            amount: 0.01,
            memo: "Darkweb Club Testnet Payment",
            metadata: {
              uid: authSession.user.uid,
              username: authSession.user.username,
              app: "darkweb-club-testnet",
            },
          },
          {
            onReadyForServerApproval: async (paymentId) => {
              paymentEl.textContent = "موافقة الخادم...";
              const res = await fetch("/api/payments/approve", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ paymentId, uid: authSession.user.uid }),
              });
              const data = await res.json();
              writeLog({ step: "approve", status: res.status, data });
            },
            onReadyForServerCompletion: async (paymentId, txid) => {
              paymentEl.textContent = "تأكيد العملية...";
              const res = await fetch("/api/payments/complete", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ paymentId, txid, uid: authSession.user.uid }),
              });
              const data = await res.json();
              paymentEl.textContent = res.ok ? "مكتمل ✓" : "خطأ في الإكمال";
              writeLog({ step: "complete", status: res.status, data });
            },
            onCancel: (paymentId) => {
              paymentEl.textContent = "ملغى";
              writeLog({ cancelled: paymentId });
            },
            onError: (error, payment) => {
              paymentEl.textContent = "فشل الدفع";
              writeLog({ error: error?.message || String(error), payment });
            },
          }
        );
      } catch (err) {
        paymentEl.textContent = "فشل الدفع";
        writeLog({ error: err?.message || String(err) });
      }
    }

    document.getElementById("connectWalletBtn").addEventListener("click", connectWallet);
    document.getElementById("payTestBtn").addEventListener("click", payTestPi);

    loadCounter();
  </script>
</body>
</html>`;
}

async function piApiRequest(env, path, method = "POST", body = null) {
  const apiKey = env?.PI_API_KEY;
  if (!apiKey) {
    return { ok: false, status: 500, error: "PI_API_KEY is not configured" };
  }
  const res = await fetch(`https://api.minepi.com/v2${path}`, {
    method,
    headers: {
      Authorization: `Key ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed = text;
  try {
    parsed = JSON.parse(text);
  } catch (_) {}
  return { ok: res.ok, status: res.status, data: parsed };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (path === "/validation-key.txt") {
      const key = env?.VALIDATION_KEY || "VALIDATION_KEY_NOT_SET";
      return new Response(key, {
        status: 200,
        headers: { "Content-Type": "text/plain; charset=utf-8", ...CORS_HEADERS },
      });
    }

    if (path === "/privacy") {
      return new Response(
        "<h1>سياسة الخصوصية</h1><p>يُستخدم UID واسم المستخدم في Pi Testnet للتحقق من الروّاد وتسجيل العمليات التجريبية.</p>",
        { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", ...CORS_HEADERS } }
      );
    }

    if (path === "/terms") {
      return new Response(
        "<h1>شروط الاستخدام</h1><p>تطبيق اختباري خاص ببيئة Pi Testnet.</p>",
        { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", ...CORS_HEADERS } }
      );
    }

    if (path === "/pioneers-status") {
      const status = await countUniqueUids(env);
      return jsonResponse({ ok: true, ...status });
    }

    if (path === "/api/register-uid" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const uid = String(body.uid || "").trim();
      const username = String(body.username || "").trim();
      if (!uid) {
        return jsonResponse({ ok: false, error: "uid is required" }, 400);
      }

      const record = { uid, username, updatedAt: new Date().toISOString() };
      await kvPut(env, `uid:${uid}`, record);
      const status = await countUniqueUids(env);
      if (!status.uids.includes(uid)) {
        status.count += 1;
        status.completed = status.count >= MAX_PIONEERS;
      }

      return jsonResponse({
        ok: true,
        ...record,
        pioneersCount: status.count,
        maxPioneers: status.max,
        completed: status.completed,
      });
    }

    if (path === "/api/payments/incomplete" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const paymentId = String(body.paymentId || "").trim();
      if (!/^[A-Za-z0-9_-]+$/.test(paymentId)) {
        return jsonResponse({ ok: false, error: "invalid paymentId" }, 400);
      }
      const info = await piApiRequest(env, `/payments/${paymentId}`, "GET");
      if (!info.ok) {
        return jsonResponse({ ok: false, paymentId, piRes: info }, info.status);
      }
      const txid = info.data?.transaction?.txid;
      const action = txid ? "complete" : "cancel";
      const piRes = await piApiRequest(env, `/payments/${paymentId}/${action}`, "POST", txid ? { txid } : null);
      return jsonResponse({ ok: piRes.ok, action, paymentId, piRes }, piRes.ok ? 200 : piRes.status);
    }

    if (path === "/api/payments/approve" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const paymentId = String(body.paymentId || "").trim();
      const uid = String(body.uid || "").trim();
      if (!paymentId) {
        return jsonResponse({ ok: false, error: "paymentId is required" }, 400);
      }

      const piRes = await piApiRequest(env, `/payments/${paymentId}/approve`, "POST");
      await kvPut(env, `u2a:${paymentId}`, {
        paymentId,
        uid,
        stage: "approved",
        piResponse: piRes,
        updatedAt: new Date().toISOString(),
      });
      return jsonResponse({ ok: piRes.ok, paymentId, piRes }, piRes.ok ? 200 : piRes.status);
    }

    if (path === "/api/payments/complete" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const paymentId = String(body.paymentId || "").trim();
      const txid = String(body.txid || "").trim();
      const uid = String(body.uid || "").trim();
      if (!paymentId || !txid) {
        return jsonResponse({ ok: false, error: "paymentId and txid are required" }, 400);
      }

      const piRes = await piApiRequest(env, `/payments/${paymentId}/complete`, "POST", { txid });
      const record = {
        paymentId,
        txid,
        uid,
        stage: "completed",
        piResponse: piRes,
        updatedAt: new Date().toISOString(),
      };
      await kvPut(env, `u2a:${paymentId}`, record);
      if (uid) {
        await kvPut(env, `paid_uid:${uid}`, record);
      }
      return jsonResponse({ ok: piRes.ok, paymentId, txid, piRes }, piRes.ok ? 200 : piRes.status);
    }

    if (path === "/" || path === "/index.html") {
      return new Response(renderHtml(env), {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8", ...CORS_HEADERS },
      });
    }

    return jsonResponse({ ok: false, error: "Not found" }, 404);
  },
};
