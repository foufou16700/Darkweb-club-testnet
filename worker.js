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
    let count = 0;
    const uids = [];
    for (const key of memoryStore.keys()) {
      if (key.startsWith("uid:")) {
        count++;
        uids.push(key.slice(4));
      }
    }
    return { count, max: MAX_PIONEERS, completed: count >= MAX_PIONEERS, uids };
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
  const appName = env?.APP_NAME || "Darkweb Club Testnet";
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${appName}</title>
  <script src="https://sdk.minepi.com/pi-sdk.js"></script>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0b1020; color: #f1f5f9; margin: 0; padding: 24px; }
    .card { max-width: 640px; margin: 0 auto; background: #131b33; border: 1px solid #26335c; border-radius: 16px; padding: 24px; }
    h1 { margin: 0 0 8px; font-size: 22px; }
    .muted { color: #94a3b8; font-size: 14px; }
    button { width: 100%; padding: 14px; border: 0; border-radius: 12px; font-size: 16px; font-weight: 700; cursor: pointer; margin-top: 12px; }
    .btn-auth { background: #f59e0b; color: #111827; }
    .btn-pay { background: #2563eb; color: #fff; }
    .box { background: #0b1020; border: 1px solid #26335c; border-radius: 12px; padding: 14px; margin-top: 14px; word-break: break-all; }
    pre { margin: 0; white-space: pre-wrap; font-size: 13px; color: #cbd5e1; }
    .links { margin-top: 18px; display: flex; gap: 14px; flex-wrap: wrap; font-size: 14px; }
    a { color: #60a5fa; text-decoration: none; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${appName}</h1>
    <div class="muted">Pi Testnet • تسجيل الروّاد عبر UID واختبار الدفع</div>

    <button class="btn-auth" id="authBtn">ربط محفظة Pi وتسجيل UID</button>
    <button class="btn-pay" id="payBtn">دفع تجريبي 0.01 Test-Pi</button>

    <div class="box" id="userBox">الحساب: غير مربوط</div>
    <div class="box" id="statusBox">عدّاد الروّاد: جاري التحميل...</div>
    <div class="box"><pre id="logBox">جاهز للاختبار.</pre></div>

    <div class="links">
      <a href="/validation-key.txt" target="_blank">validation-key.txt</a>
      <a href="/privacy" target="_blank">سياسة الخصوصية</a>
      <a href="/terms" target="_blank">شروط الاستخدام</a>
      <a href="/pioneers-status" target="_blank">حالة الروّاد (JSON)</a>
    </div>
  </div>

  <script>
    const Pi = window.Pi;
    let currentAuth = null;
    const logEl = document.getElementById("logBox");
    const userEl = document.getElementById("userBox");
    const statusEl = document.getElementById("statusBox");

    function log(msg) {
      logEl.textContent = typeof msg === "string" ? msg : JSON.stringify(msg, null, 2);
    }

    async function refreshStatus() {
      try {
        const res = await fetch("/pioneers-status");
        const data = await res.json();
        statusEl.textContent = "عدّاد الروّاد: " + data.count + " / " + data.max + (data.completed ? " (مكتمل)" : "");
      } catch (e) {
        statusEl.textContent = "عدّاد الروّاد: تعذر الجلب";
      }
    }

    if (Pi) {
      Pi.init({ version: "2.0", sandbox: true });
    }

    document.getElementById("authBtn").addEventListener("click", async () => {
      try {
        if (!Pi) throw new Error("Pi SDK غير متاح. افتح الرابط داخل Pi Browser.");
        const auth = await Pi.authenticate(["username", "payments"], (payment) => {
          log({ incompletePayment: payment });
        });
        currentAuth = auth;
        const uid = auth.user.uid;
        const username = auth.user.username;

        const res = await fetch("/api/register-uid", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ uid, username }),
        });
        const saved = await res.json();
        userEl.textContent = "الحساب: @" + username + " | UID: " + uid;
        log(saved);
        await refreshStatus();
      } catch (err) {
        log({ error: err.message || String(err) });
      }
    });

    document.getElementById("payBtn").addEventListener("click", async () => {
      try {
        if (!Pi) throw new Error("Pi SDK غير متاح.");
        if (!currentAuth) throw new Error("سجّل الدخول أولاً.");

        await Pi.createPayment(
          {
            amount: 0.01,
            memo: "Darkweb Club Testnet U2A check",
            metadata: { uid: currentAuth.user.uid, username: currentAuth.user.username },
          },
          {
            onReadyForServerApproval: async (paymentId) => {
              const r = await fetch("/api/payments/approve", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ paymentId, uid: currentAuth.user.uid }),
              });
              log({ step: "approved", data: await r.json() });
            },
            onReadyForServerCompletion: async (paymentId, txid) => {
              const r = await fetch("/api/payments/complete", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ paymentId, txid, uid: currentAuth.user.uid }),
              });
              log({ step: "completed", data: await r.json() });
            },
            onCancel: (paymentId) => log({ cancelled: paymentId }),
            onError: (error, payment) => log({ error: error.message || String(error), payment }),
          }
        );
      } catch (err) {
        log({ error: err.message || String(err) });
      }
    });

    refreshStatus();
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
        "<h1>سياسة الخصوصية</h1><p>نستخدم UID واسم المستخدم في Pi Testnet للتحقق من الروّاد ومعالجة المدفوعات التجريبية.</p>",
        { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", ...CORS_HEADERS } }
      );
    }

    if (path === "/terms") {
      return new Response(
        "<h1>شروط الاستخدام</h1><p>هذا التطبيق مخصص لاختبارات Pi Testnet.</p>",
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

      const record = {
        uid,
        username,
        updatedAt: new Date().toISOString(),
      };
      await kvPut(env, `uid:${uid}`, record);
      const status = await countUniqueUids(env);

      return jsonResponse({
        ok: true,
        ...record,
        pioneersCount: status.count,
        maxPioneers: status.max,
        completed: status.completed,
      });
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
