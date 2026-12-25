const SERVICE_NAME = "darkweb-club-testnet";
const MAX_PIONEERS = 5;
const TEST_AMOUNT = "0.01";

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

function renderAppHtml() {
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>DarkWeb Club Pi • بوابة الروّاد الـ 5</title>
  <script src="https://sdk.minepi.com/pi-sdk.js"></script>
  <style>
    :root {
      --bg: #070c18;
      --card: #10192f;
      --card-2: #172341;
      --text: #f1f5f9;
      --muted: #94a3b8;
      --gold: #f59e0b;
      --blue: #2563eb;
      --ok: #10b981;
      --warn: #eab308;
      --err: #ef4444;
      --line: rgba(148, 163, 184, 0.2);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      font-family: system-ui, -apple-system, sans-serif;
      background: radial-gradient(circle at top, #1d2e5c, var(--bg) 62%);
      color: var(--text);
      display: grid;
      place-items: center;
      padding: 18px;
    }
    .card {
      width: 100%;
      max-width: 520px;
      background: var(--card);
      border: 1px solid var(--line);
      border-radius: 20px;
      padding: 22px;
      display: grid;
      gap: 14px;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
    }
    .top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .badge {
      padding: 5px 11px;
      border-radius: 999px;
      background: rgba(59, 130, 246, 0.18);
      color: #93c5fd;
      font-size: 12.5px;
      font-weight: 700;
    }
    .quota {
      padding: 5px 11px;
      border-radius: 999px;
      background: var(--card-2);
      border: 1px solid var(--line);
      font-size: 12.5px;
      font-weight: 700;
      color: #fde68a;
    }
    h1 { margin: 0; font-size: 20px; }
    p { margin: 0; color: var(--muted); font-size: 13.5px; line-height: 1.6; }
    button {
      width: 100%;
      padding: 13px 16px;
      border: 0;
      border-radius: 12px;
      font-size: 15px;
      font-weight: 700;
      cursor: pointer;
    }
    .auth { background: var(--gold); color: #0f172a; }
    .pay { background: var(--blue); color: #fff; }
    .box {
      background: var(--card-2);
      border: 1px solid var(--line);
      border-radius: 14px;
      padding: 14px;
      display: grid;
      gap: 8px;
      font-size: 13.5px;
    }
    .row { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .copy { width: auto; padding: 6px 12px; font-size: 12px; background: rgba(255,255,255,0.12); color: var(--text); }
    code { color: #fde68a; word-break: break-all; }
    pre {
      margin: 0;
      padding: 12px;
      border-radius: 12px;
      background: #040711;
      border: 1px solid var(--line);
      font-size: 12.5px;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .ok { color: var(--ok); }
    .warn { color: var(--warn); }
    .err { color: var(--err); }
  </style>
</head>
<body>
  <main class="card">
    <div class="top">
      <span class="badge">${SERVICE_NAME} • Testnet</span>
      <span class="quota" id="quotaText">الروّاد المكتملون: 0 / ${MAX_PIONEERS}</span>
    </div>
    <h1>بوابة الروّاد الـ 5</h1>
    <p>اربط محفظة Pi داخل Pi Browser ثم أكمل معاملة <code>${TEST_AMOUNT} Test-Pi</code> ليتم توثيق حسابك ضمن حد الـ 5 روّاد.</p>

    <button class="auth" id="authBtn" type="button">ربط محفظة Pi وتسجيل UID</button>
    <button class="pay" id="payBtn" type="button">دفع تجريبي ${TEST_AMOUNT} Test-Pi</button>

    <section class="box">
      <div class="row">
        <strong id="userLabel">الحساب: غير مربوط</strong>
        <button class="copy" id="copyBtn" type="button">نسخ UID</button>
      </div>
      <div>UID: <code id="uidText">—</code></div>
    </section>

    <pre id="status">الحالة: بانتظار البدء...</pre>
  </main>

  <script>
    const API_BASE = "";
    const statusEl = document.getElementById("status");
    const quotaEl = document.getElementById("quotaText");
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
        quotaEl.textContent = \`الروّاد المكتملون: \${data.paidCount ?? 0} / ${MAX_PIONEERS}\`;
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
        if (!piRes.ok) {
          return jsonResponse(request, { error: "Pi complete failed", details: piRes.data }, piRes.status);
        }

        const recorded = await recordCompletedPayment(env, body);
        if (!recorded.ok) {
          return jsonResponse(request, recorded, recorded.statusCode || 400);
        }
        return jsonResponse(request, recorded);
      }

      return jsonResponse(request, { error: "Not found" }, 404);
    } catch (err) {
      return jsonResponse(request, { error: err?.message || "Internal error" }, 500);
    }
  },
};
