const SERVICE_NAME = "darkweb-club-testnet";
const MAX_PIONEERS = 5;
const TEST_AMOUNT = "0.01";
const VALIDATION_KEY =
  "a2ecb35ee7cf0d3346e5039bbda0dc50ce4daa199fe32b52f084e57d764aa6a3aa403cde442f732143387c28a5d44ad7a67d2fcaee0c264e1158c932e89f65b5";

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "*";
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Admin-Key",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function jsonResponse(request, data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...corsHeaders(request),
      ...extraHeaders,
    },
  });
}

function htmlResponse(request, html, status = 200) {
  return new Response(html, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      ...corsHeaders(request),
    },
  });
}

function textResponse(request, text, status = 200) {
  return new Response(text, {
    status,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      ...corsHeaders(request),
    },
  });
}

function isAuthorizedAdmin(request, env) {
  if (!env.ADMIN_SECRET) return false;
  const provided = request.headers.get("X-Admin-Key") || "";
  return provided.length > 0 && provided === env.ADMIN_SECRET;
}

async function readPioneersList(env) {
  if (!env.PIONEERS_KV) return [];
  const raw = await env.PIONEERS_KV.get("pioneers_index");
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function getStats(env) {
  const list = await readPioneersList(env);
  const completed = list.filter((p) => p.status === "completed");
  const paidCount = completed.length;
  return {
    paidCount,
    completedCount: paidCount,
    maxPioneers: MAX_PIONEERS,
    remainingSlots: Math.max(0, MAX_PIONEERS - paidCount),
    registeredCount: list.length,
    pioneers: list.map((p) => ({
      uidMasked: p.uid ? `${p.uid.slice(0, 4)}...${p.uid.slice(-4)}` : "",
      username: p.username || "",
      status: p.status || "registered",
      paymentId: p.paymentId || null,
      txid: p.txid || null,
      paidAt: p.paidAt || null,
    })),
  };
}

async function verifyPiUser(accessToken, expectedUid) {
  if (!accessToken) return { ok: false, error: "missing accessToken" };
  const res = await fetch("https://api.minepi.com/v2/me", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return { ok: false, error: `Pi /me failed (${res.status})` };
  const me = await res.json().catch(() => null);
  if (!me?.uid || (expectedUid && me.uid !== expectedUid)) {
    return { ok: false, error: "UID mismatch with Pi token" };
  }
  return { ok: true, me };
}

async function callPiApi(env, path, method = "POST", body = null) {
  if (!env.PI_API_KEY) {
    throw new Error("PI_API_KEY secret is missing");
  }
  const res = await fetch(`https://api.minepi.com/v2${path}`, {
    method,
    headers: {
      Authorization: `Key ${env.PI_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  return { status: res.status, ok: res.ok, data };
}

async function registerPioneer(env, payload) {
  const uid = String(payload.uid || "").trim();
  const username = String(payload.username || "").trim();
  if (!uid) return { ok: false, error: "uid is required" };

  if (!env.PIONEERS_KV) {
    return { ok: true, kvEnabled: false, uid, username, status: "registered" };
  }

  const list = await readPioneersList(env);
  const idx = list.findIndex((p) => p.uid === uid);
  if (idx >= 0) {
    list[idx] = { ...list[idx], username: username || list[idx].username };
    await env.PIONEERS_KV.put("pioneers_index", JSON.stringify(list));
    return { ok: true, existing: true, status: list[idx].status };
  }

  list.push({
    uid,
    username,
    status: "registered",
    service: SERVICE_NAME,
    registeredAt: new Date().toISOString(),
  });
  await env.PIONEERS_KV.put("pioneers_index", JSON.stringify(list));
  return { ok: true, existing: false, status: "registered" };
}

async function recordCompletedPayment(env, payload) {
  const uid = String(payload.uid || "").trim();
  const username = String(payload.username || "").trim();
  const paymentId = String(payload.paymentId || "").trim();
  const txid = String(payload.txid || "").trim();

  if (!uid || !paymentId) {
    return { ok: false, error: "uid and paymentId are required" };
  }

  if (!env.PIONEERS_KV) {
    throw new Error("PIONEERS_KV binding is missing");
  }

  const list = await readPioneersList(env);
  const completedCount = list.filter((p) => p.status === "completed").length;
  const existingIdx = list.findIndex((p) => p.uid === uid);

  if (existingIdx >= 0 && list[existingIdx].status === "completed") {
    const stats = await getStats(env);
    return { ok: true, duplicate: true, ...stats };
  }

  if (completedCount >= MAX_PIONEERS) {
    return { ok: false, statusCode: 409, error: "Pioneer quota (5) is full" };
  }

  const entry = {
    uid,
    username: username || (existingIdx >= 0 ? list[existingIdx].username : ""),
    status: "completed",
    paymentId,
    txid,
    amount: TEST_AMOUNT,
    service: SERVICE_NAME,
    paidAt: new Date().toISOString(),
  };

  if (existingIdx >= 0) {
    list[existingIdx] = { ...list[existingIdx], ...entry };
  } else {
    list.push(entry);
  }

  await env.PIONEERS_KV.put("pioneers_index", JSON.stringify(list));
  await env.PIONEERS_KV.put(`payment:${paymentId}`, JSON.stringify(entry));

  const stats = await getStats(env);
  return { ok: true, duplicate: false, ...stats };
}

function renderLegalHtml(title, bodyHtml) {
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${title} - ${SERVICE_NAME}</title>
  <style>
    body {
      margin: 0;
      font-family: system-ui, -apple-system, sans-serif;
      background: #f5f2eb;
      color: #18221f;
      padding: 24px;
      line-height: 1.8;
    }
    main {
      max-width: 720px;
      margin: 0 auto;
      background: #ffffff;
      border: 1px solid #d7e2dd;
      border-radius: 20px;
      padding: 26px;
      box-shadow: 0 14px 36px rgba(15, 58, 49, 0.08);
    }
    h1 { margin-top: 0; font-size: 22px; color: #0f5132; }
    a { color: #9a3412; font-weight: 700; text-decoration: none; }
    a:hover { text-decoration: underline; }
  </style>
</head>
<body>
  <main>
    <h1>${title}</h1>
    ${bodyHtml}
    <p><a href="/">العودة إلى بوابة الروّاد</a></p>
  </main>
</body>
</html>`;
}

function renderAppHtml() {
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>منصة الروّاد • ${SERVICE_NAME}</title>
  <script src="https://sdk.minepi.com/pi-sdk.js"></script>
  <style>
    :root {
      --bg-cream: #f5f2eb;
      --bg-mint: #e5f1ec;
      --surface: #ffffff;
      --surface-soft: #f1f6f4;
      --ink: #16221e;
      --muted: #52645e;
      --emerald: #0f766e;
      --emerald-dark: #115e59;
      --terracotta: #c2410c;
      --terracotta-dark: #9a3412;
      --ok: #15803d;
      --warn: #b45309;
      --err: #b91c1c;
      --line: #cfe0d9;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      font-family: system-ui, -apple-system, sans-serif;
      background:
        radial-gradient(circle at 12% 0%, var(--bg-mint) 0%, transparent 48%),
        radial-gradient(circle at 92% 12%, #ffedd5 0%, transparent 42%),
        var(--bg-cream);
      color: var(--ink);
      display: grid;
      place-items: center;
      padding: 18px;
    }
    .shell {
      width: 100%;
      max-width: 520px;
      background: var(--surface);
      border: 1px solid var(--line);
      border-radius: 24px;
      padding: 22px;
      display: grid;
      gap: 14px;
      box-shadow: 0 22px 50px rgba(15, 76, 68, 0.12);
    }
    .hero {
      display: flex;
      align-items: center;
      gap: 14px;
      background: linear-gradient(135deg, #0f766e 0%, #134e4a 100%);
      color: #ffffff;
      border-radius: 18px;
      padding: 16px;
    }
    .hero-logo {
      width: 52px;
      height: 52px;
      flex: 0 0 auto;
      border-radius: 14px;
      background: rgba(255, 255, 255, 0.16);
      display: grid;
      place-items: center;
    }
    .hero h1 { margin: 0; font-size: 19px; }
    .hero p { margin: 4px 0 0; font-size: 12.5px; color: #d1fae5; }
    .meta-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .pill {
      padding: 6px 12px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 700;
      background: var(--surface-soft);
      color: var(--emerald-dark);
      border: 1px solid var(--line);
    }
    .meter-wrap {
      background: var(--surface-soft);
      border: 1px solid var(--line);
      border-radius: 14px;
      padding: 12px;
      display: grid;
      gap: 8px;
    }
    .meter-head {
      display: flex;
      justify-content: space-between;
      font-size: 13px;
      font-weight: 700;
    }
    .meter-track {
      height: 10px;
      border-radius: 999px;
      background: #dce8e3;
      overflow: hidden;
    }
    .meter-fill {
      height: 100%;
      width: 0%;
      background: linear-gradient(90deg, var(--emerald), #16a34a);
      transition: width 0.3s ease;
    }
    button {
      width: 100%;
      padding: 13px 16px;
      border: 0;
      border-radius: 14px;
      font-size: 15px;
      font-weight: 700;
      cursor: pointer;
    }
    .auth { background: var(--terracotta); color: #ffffff; }
    .auth:hover { background: var(--terracotta-dark); }
    .pay { background: var(--emerald); color: #ffffff; }
    .pay:hover { background: var(--emerald-dark); }
    .account {
      background: var(--surface-soft);
      border: 1px solid var(--line);
      border-radius: 16px;
      padding: 14px;
      display: grid;
      gap: 8px;
      font-size: 13.5px;
    }
    .row { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .copy {
      width: auto;
      padding: 6px 12px;
      font-size: 12px;
      background: #ffffff;
      color: var(--ink);
      border: 1px solid var(--line);
    }
    code { color: var(--terracotta-dark); word-break: break-all; }
    pre {
      margin: 0;
      padding: 12px;
      border-radius: 14px;
      background: #16221e;
      color: #ecfdf5;
      font-size: 12.5px;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .ok { color: #86efac; }
    .warn { color: #fde68a; }
    .err { color: #fca5a5; }
    .footer-links {
      display: flex;
      gap: 14px;
      justify-content: center;
      font-size: 12.5px;
    }
    .footer-links a { color: var(--emerald-dark); text-decoration: none; font-weight: 600; }
  </style>
</head>
<body>
  <main class="shell">
    <header class="hero">
      <div class="hero-logo" aria-hidden="true">
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.2">
          <path d="M12 3l7 4v5c0 5-3 8-7 9-4-1-7-4-7-9V7l7-4z" />
          <path d="M9 12l2 2 4-4" />
        </svg>
      </div>
      <div>
        <h1>بوابة توثيق الروّاد</h1>
        <p>${SERVICE_NAME} • اختبار Pi Testnet</p>
      </div>
    </header>

    <div class="meta-bar">
      <span class="pill">الدفعة: ${TEST_AMOUNT} Test-Pi</span>
      <span class="pill" id="quotaText">الروّاد المكتملون: 0 / ${MAX_PIONEERS}</span>
    </div>

    <section class="meter-wrap">
      <div class="meter-head">
        <span>اكتمال الحصة</span>
        <span id="slotsText">5 مقاعد متبقية</span>
      </div>
      <div class="meter-track">
        <div class="meter-fill" id="meterFill"></div>
      </div>
    </section>

    <button class="auth" id="authBtn" type="button">ربط محفظة Pi وتسجيل UID</button>
    <button class="pay" id="payBtn" type="button">دفع تجريبي ${TEST_AMOUNT} Test-Pi</button>

    <section class="account">
      <div class="row">
        <strong id="userLabel">الحساب: غير مربوط</strong>
        <button class="copy" id="copyBtn" type="button">نسخ UID</button>
      </div>
      <div>UID: <code id="uidText">—</code></div>
    </section>

    <pre id="status">الحالة: بانتظار البدء...</pre>

    <nav class="footer-links">
      <a href="/privacy">سياسة الخصوصية</a>
      <a href="/terms">شروط الاستخدام</a>
      <a href="/validation-key.txt">Validation Key</a>
    </nav>
  </main>

  <script>
    const API_BASE = "";
    const statusEl = document.getElementById("status");
    const quotaEl = document.getElementById("quotaText");
    const slotsEl = document.getElementById("slotsText");
    const meterEl = document.getElementById("meterFill");
    const userLabelEl = document.getElementById("userLabel");
    const uidTextEl = document.getElementById("uidText");
    let session = null;

    function setStatus(msg, cls = "") {
      statusEl.className = cls;
      statusEl.textContent = "الحالة: " + msg;
    }

    function ensurePi() {
      if (!window.Pi) {
        setStatus("Pi SDK غير محمّل. افتح الصفحة من Pi Browser.", "warn");
        return false;
      }
      try {
        window.Pi.init({ version: "2.0", sandbox: true });
        return true;
      } catch (e) {
        setStatus("فشل تهيئة Pi SDK: " + (e?.message || e), "err");
        return false;
      }
    }

    async function postJson(path, body) {
      const res = await fetch(API_BASE + path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || ("HTTP " + res.status));
      return data;
    }

    async function refreshStats() {
      try {
        const res = await fetch(API_BASE + "/pioneers-status");
        if (!res.ok) return;
        const data = await res.json();
        const paid = Number(data.paidCount ?? 0);
        const remaining = Number(data.remainingSlots ?? Math.max(0, ${MAX_PIONEERS} - paid));
        quotaEl.textContent = "الروّاد المكتملون: " + paid + " / ${MAX_PIONEERS}";
        slotsEl.textContent = remaining + " مقاعد متبقية";
        meterEl.style.width = Math.min(100, (paid / ${MAX_PIONEERS}) * 100) + "%";
      } catch (_) {}
    }

    async function onIncompletePaymentFound(payment) {
      const paymentId = payment?.identifier;
      const txid = payment?.transaction?.txid || "";
      setStatus("تم رصد عملية معلقة: " + paymentId, "warn");
      if (!paymentId || !txid) return;
      try {
        const data = await postJson("/api/payments/complete", {
          paymentId,
          txid,
          uid: session?.user?.uid,
          username: session?.user?.username,
          accessToken: session?.accessToken
        });
        setStatus("تم إكمال العملية المعلقة: " + JSON.stringify(data), "ok");
        await refreshStats();
      } catch (e) {
        setStatus("فشل إكمال العملية المعلقة: " + e.message, "err");
      }
    }

    document.getElementById("authBtn").addEventListener("click", async () => {
      if (!ensurePi()) return;
      setStatus("جاري طلب صلاحيات Pi...");
      try {
        const auth = await window.Pi.authenticate(["username", "payments"], onIncompletePaymentFound);
        session = auth;
        userLabelEl.textContent = "الحساب: @" + auth.user.username;
        uidTextEl.textContent = auth.user.uid;
        const reg = await postJson("/register-uid", {
          uid: auth.user.uid,
          username: auth.user.username,
          accessToken: auth.accessToken
        });
        setStatus("تم الربط وتسجيل UID: " + JSON.stringify(reg), "ok");
        await refreshStats();
      } catch (e) {
        setStatus("فشل الربط: " + (e?.message || e), "err");
      }
    });

    document.getElementById("copyBtn").addEventListener("click", async () => {
      const uid = session?.user?.uid;
      if (!uid) return setStatus("لا يوجد UID لنسخه.", "warn");
      await navigator.clipboard?.writeText(uid).catch(() => {});
      setStatus("تم نسخ UID.", "ok");
    });

    document.getElementById("payBtn").addEventListener("click", async () => {
      if (!ensurePi()) return;
      if (!session?.user?.uid) return setStatus("اربط المحفظة أولاً.", "warn");
      try {
        setStatus("جاري فتح نافذة الدفع...");
        await window.Pi.createPayment(
          {
            amount: ${TEST_AMOUNT},
            memo: "Pioneer verification (${SERVICE_NAME})",
            metadata: { uid: session.user.uid, service: "${SERVICE_NAME}" }
          },
          {
            onReadyForServerApproval: async (paymentId) => {
              setStatus("موافقة الخادم على الدفع: " + paymentId);
              await postJson("/api/payments/approve", {
                paymentId,
                uid: session.user.uid,
                accessToken: session.accessToken
              });
            },
            onReadyForServerCompletion: async (paymentId, txid) => {
              setStatus("إتمام الدفع وتوثيق الرائد: " + txid);
              const done = await postJson("/api/payments/complete", {
                paymentId,
                txid,
                uid: session.user.uid,
                username: session.user.username,
                accessToken: session.accessToken
              });
              setStatus("اكتمل الدفع بنجاح: " + JSON.stringify(done), "ok");
              await refreshStats();
            },
            onCancel: (paymentId) => setStatus("تم إلغاء الدفع: " + paymentId, "warn"),
            onError: (err) => setStatus("خطأ في الدفع: " + (err?.message || err), "err")
          }
        );
      } catch (e) {
        setStatus("تعذر بدء الدفع: " + (e?.message || e), "err");
      }
    });

    ensurePi();
    refreshStats();
  </script>
</body>
</html>`;
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (request.method === "GET" && path === "/") {
        return htmlResponse(request, renderAppHtml());
      }

      if (
        request.method === "GET" &&
        (path === "/validation-key.txt" || path === "/.well-known/validation-key.txt")
      ) {
        return textResponse(request, VALIDATION_KEY);
      }

      if (request.method === "GET" && path === "/privacy") {
        return htmlResponse(
          request,
          renderLegalHtml(
            "سياسة الخصوصية",
            "<p>يستخدم تطبيق darkweb-club-testnet معرّف المستخدم (UID) واسم المستخدم في Pi وبيانات المعاملات التجريبية (paymentId / txid) فقط لتوثيق الربط وإتمام المدفوعات ضمن بيئة الاختبار.</p><p>لا يتم بيع البيانات أو مشاركتها لأغراض إعلانية، ولا يُطلب إدخال عبارة الاسترداد (Passphrase) نهائياً.</p>"
          )
        );
      }

      if (request.method === "GET" && path === "/terms") {
        return htmlResponse(
          request,
          renderLegalHtml(
            "شروط الاستخدام",
            "<p>هذا التطبيق مخصص لاختبار التكامل مع Pi SDK وPi Browser وفق الشروط المعلنة، وتخضع العمليات لحدود الاختبار والاعتماد.</p>"
          )
        );
      }

      if (request.method === "GET" && path === "/pioneers-status") {
        const stats = await getStats(env);
        return jsonResponse(request, stats);
      }

      if (request.method === "GET" && path === "/admin/pioneers") {
        if (!isAuthorizedAdmin(request, env)) {
          return jsonResponse(request, { error: "Unauthorized" }, 401);
        }
        const list = await readPioneersList(env);
        return jsonResponse(request, { count: list.length, pioneers: list });
      }

      if (request.method === "POST" && path === "/register-uid") {
        const body = await request.json().catch(() => ({}));
        if (body.accessToken) {
          const check = await verifyPiUser(body.accessToken, body.uid);
          if (!check.ok) return jsonResponse(request, { error: check.error }, 401);
        }
        const result = await registerPioneer(env, body);
        return jsonResponse(request, result, result.ok ? 200 : 400);
      }

      if (request.method === "POST" && path === "/api/payments/approve") {
        const body = await request.json().catch(() => ({}));
        const paymentId = String(body.paymentId || "").trim();
        if (!paymentId) return jsonResponse(request, { error: "paymentId is required" }, 400);

        const stats = await getStats(env);
        if (stats.paidCount >= MAX_PIONEERS) {
          return jsonResponse(request, { error: "Pioneer quota (5) is full" }, 409);
        }

        const piRes = await callPiApi(env, `/payments/${paymentId}/approve`, "POST");
        if (!piRes.ok) {
          return jsonResponse(request, { error: "Pi approve failed", details: piRes.data }, piRes.status);
        }
        return jsonResponse(request, { ok: true, paymentId, pi: piRes.data });
      }

      if (request.method === "POST" && path === "/api/payments/complete") {
        const body = await request.json().catch(() => ({}));
        const paymentId = String(body.paymentId || "").trim();
        const txid = String(body.txid || "").trim();
        if (!paymentId || !txid) {
          return jsonResponse(request, { error: "paymentId and txid are required" }, 400);
        }

        const piRes = await callPiApi(env, `/payments/${paymentId}/complete`, "POST", { txid });
        if (!piRes.ok)
