const VALIDATION_KEY = "A2ecb35ee7cf0d3346e5039bbda0dc50ce4daa199fe32b52f084e57d764aa6a3aa403cde442f732143387c28a5d44ad7a67d2fcaee0c264e1158c932e89f65b5";
const SERVICE_NAME = "darkweb-club-testnet";
const MAX_PIONEERS = 5;
const TEST_AMOUNT = "0.01";

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...extraHeaders,
    },
  });
}

function htmlResponse(html, status = 200) {
  return new Response(html, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

function isAuthorizedAdmin(request, env) {
  if (!env.ADMIN_SECRET) return false;
  const provided = request.headers.get("X-Admin-Key") || "";
  return provided.length > 0 && provided === env.ADMIN_SECRET;
}

async function getStats(env) {
  if (!env.PIONEERS_KV) {
    return { paidCount: 0, remainingSlots: MAX_PIONEERS, pioneers: [] };
  }
  const raw = await env.PIONEERS_KV.get("pioneers_index");
  const list = raw ? JSON.parse(raw) : [];
  const paidCount = list.length;
  return {
    paidCount,
    remainingSlots: Math.max(0, MAX_PIONEERS - paidCount),
    pioneers: list,
  };
}

async function recordPioneerPayment(env, payload) {
  if (!env.PIONEERS_KV) {
    throw new Error("PIONEERS_KV binding is missing");
  }
  const uid = String(payload.uid || "").trim();
  const username = String(payload.username || "").trim();
  const paymentId = String(payload.paymentId || "").trim();
  const txid = String(payload.txid || "").trim();

  if (!uid || !paymentId) {
    return { ok: false, error: "uid and paymentId are required" };
  }

  const current = await getStats(env);
  const existing = current.pioneers.find((p) => p.uid === uid || p.paymentId === paymentId);
  if (existing) {
    return { ok: true, duplicate: true, paidCount: current.paidCount };
  }

  if (current.paidCount >= MAX_PIONEERS) {
    return { ok: false, error: "Pioneer quota (5) is full" };
  }

  const entry = {
    uid,
    username,
    paymentId,
    txid,
    amount: TEST_AMOUNT,
    service: SERVICE_NAME,
    paidAt: new Date().toISOString(),
  };

  const updated = [...current.pioneers, entry];
  await env.PIONEERS_KV.put("pioneers_index", JSON.stringify(updated));
  await env.PIONEERS_KV.put(`payment:${paymentId}`, JSON.stringify(entry));

  return {
    ok: true,
    duplicate: false,
    paidCount: updated.length,
    remainingSlots: Math.max(0, MAX_PIONEERS - updated.length),
  };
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

function renderAppHtml() {
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>DarkWeb Club Pi (Testnet)</title>
  <script src="https://sdk.minepi.com/pi-sdk.js"></script>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0b1020; color: #eef2ff; margin: 0; padding: 24px; }
    .card { max-width: 560px; margin: 0 auto; background: #131b33; border: 1px solid #26335c; border-radius: 16px; padding: 24px; }
    .badge { display: inline-block; padding: 4px 10px; border-radius: 999px; background: #1f2d56; color: #93c5fd; font-size: 13px; }
    button { width: 100%; padding: 14px; border: 0; border-radius: 12px; font-size: 16px; font-weight: 700; cursor: pointer; margin-top: 12px; }
    .auth { background: #f59e0b; color: #111827; }
    .pay { background: #2563eb; color: #fff; }
    .box { margin-top: 16px; padding: 14px; border-radius: 12px; background: #0b1020; border: 1px solid #222f54; font-size: 14px; line-height: 1.7; }
    code { color: #fde68a; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">DarkWeb Club Pi • Testnet</span>
    <h1>بوابة الروّاد الـ 5 (Testnet)</h1>
    <p>اختبار ربط محفظة Pi وتسجيل الدفعة التجريبية <code>${TEST_AMOUNT} Test-Pi</code> على خدمة <code>${SERVICE_NAME}</code>.</p>
    <button class="auth" id="authBtn">ربط محفظة Pi وتسجيل UID</button>
    <button class="pay" id="payBtn" disabled>دفع تجريبي ${TEST_AMOUNT} Test-Pi</button>
    <div class="box" id="statusBox">الحالة: بانتظار الربط...</div>
    <div class="box" id="statsBox">جاري تحميل عدّاد الروّاد...</div>
  </div>
  <script>
    const Pi = window.Pi;
    let currentUser = null;
    const statusBox = document.getElementById("statusBox");
    const statsBox = document.getElementById("statsBox");
    const authBtn = document.getElementById("authBtn");
    const payBtn = document.getElementById("payBtn");

    function setStatus(msg) { statusBox.textContent = "الحالة: " + msg; }

    async function refreshStats() {
      try {
        const r = await fetch("/api/pioneers/stats");
        const d = await r.json();
        statsBox.textContent = "المدفوعون: " + d.paidCount + " / 5 | المتبقي: " + d.remainingSlots;
      } catch {
        statsBox.textContent = "تعذر جلب عدّاد الروّاد.";
      }
    }

    Pi.init({ version: "2.0", sandbox: true });

    authBtn.addEventListener("click", async () => {
      try {
        setStatus("جاري تسجيل الدخول...");
        const auth = await Pi.authenticate(["username", "payments"], () => {});
        currentUser = auth.user;
        payBtn.disabled = false;
        setStatus("تم الربط: @" + currentUser.username + " (" + currentUser.uid + ")");
      } catch (e) {
        setStatus("فشل الربط: " + (e && e.message ? e.message : e));
      }
    });

    payBtn.addEventListener("click", async () => {
      if (!currentUser) return setStatus("اربط المحفظة أولاً.");
      try {
        setStatus("فتح نافذة الدفع التجريبي...");
        await Pi.createPayment(
          {
            amount: ${TEST_AMOUNT},
            memo: "DarkWeb Club Pi Testnet Pioneer Verification",
            metadata: { service: "${SERVICE_NAME}", uid: currentUser.uid },
          },
          {
            onReadyForServerApproval: async (paymentId) => {
              setStatus("تأكيد الخادم (Approve)...");
              await fetch("/api/payments/approve", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ paymentId, uid: currentUser.uid, username: currentUser.username }),
              });
            },
            onReadyForServerCompletion: async (paymentId, txid) => {
              setStatus("إكمال الخادم (Complete)...");
              const res = await fetch("/api/payments/complete", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ paymentId, txid, uid: currentUser.uid, username: currentUser.username }),
              });
              const data = await res.json();
              if (!res.ok || !data.ok) {
                setStatus("تنبيه بعد الدفع: " + (data.error || "راجع السجل"));
              } else {
                setStatus("تم تسجيل الدفعة بنجاح! العدد الحالي: " + data.paidCount + "/5");
              }
              await refreshStats();
            },
            onCancel: () => setStatus("تم إلغاء الدفع."),
            onError: (err) => setStatus("خطأ في الدفع: " + (err && err.message ? err.message : err)),
          }
        );
      } catch (e) {
        setStatus("تعذر بدء الدفع: " + (e && e.message ? e.message : e));
      }
    });

    refreshStats();
  </script>
</body>
</html>`;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === "/validation-key.txt") {
      return new Response(VALIDATION_KEY, {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
      });
    }

    if (pathname === "/health") {
      return jsonResponse({
        ok: true,
        service: SERVICE_NAME,
        hasAdminSecret: Boolean(env.ADMIN_SECRET),
        hasPiApiKey: Boolean(env.PI_API_KEY),
        hasKv: Boolean(env.PIONEERS_KV),
      });
    }

    if (pathname === "/api/pioneers/stats" && request.method === "GET") {
      const stats = await getStats(env);
      return jsonResponse({
        ok: true,
        service: SERVICE_NAME,
        paidCount: stats.paidCount,
        remainingSlots: stats.remainingSlots,
      });
    }

    if (pathname === "/api/admin/pioneers" && request.method === "GET") {
      if (!isAuthorizedAdmin(request, env)) {
        return jsonResponse({ ok: false, error: "Unauthorized" }, 401);
      }
      const stats = await getStats(env);
      return jsonResponse({ ok: true, service: SERVICE_NAME, ...stats });
    }

    if (pathname === "/api/payments/approve" && request.method === "POST") {
      try {
        const body = await request.json();
        const paymentId = String(body.paymentId || "").trim();
        if (!paymentId) return jsonResponse({ ok: false, error: "paymentId required" }, 400);
        const piRes = await callPiApi(env, `/payments/${encodeURIComponent(paymentId)}/approve`, "POST");
        return jsonResponse({ ok: piRes.ok, pi: piRes.data }, piRes.ok ? 200 : piRes.status);
      } catch (err) {
        return jsonResponse({ ok: false, error: err.message }, 500);
      }
    }

    if (pathname === "/api/payments/complete" && request.method === "POST") {
      try {
        const body = await request.json();
        const paymentId = String(body.paymentId || "").trim();
        const txid = String(body.txid || "").trim();
        if (!paymentId || !txid) {
          return jsonResponse({ ok: false, error: "paymentId and txid required" }, 400);
        }
        const piRes = await callPiApi(env, `/payments/${encodeURIComponent(paymentId)}/complete`, "POST", { txid });
        if (!piRes.ok) {
          return jsonResponse({ ok: false, error: "Pi complete failed", pi: piRes.data }, piRes.status);
        }
        const recorded = await recordPioneerPayment(env, { ...body, paymentId, txid });
        return jsonResponse(recorded, recorded.ok ? 200 : 409);
      } catch (err) {
        return jsonResponse({ ok: false, error: err.message }, 500);
      }
    }

    if (pathname === "/" || pathname === "/index.html") {
      return htmlResponse(renderAppHtml());
    }

    return jsonResponse({ ok: false, error: "Not Found" }, 404);
  },
};
