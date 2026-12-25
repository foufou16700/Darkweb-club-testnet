const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Admin-Key",
};

const memoryUsers = new Map();

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...CORS_HEADERS,
    },
  });
}

function isAuthorizedAdmin(request, env) {
  if (!env.ADMIN_SECRET) return false;
  const xAdminKey = (request.headers.get("X-Admin-Key") || "").trim();
  const authHeader = (request.headers.get("Authorization") || "").trim();
  const bearer = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : "";
  return xAdminKey === env.ADMIN_SECRET || bearer === env.ADMIN_SECRET;
}

async function savePioneer(env, record) {
  if (env.PIONEERS_KV) {
    await env.PIONEERS_KV.put(`uid:${record.uid}`, JSON.stringify(record));
    return;
  }
  memoryUsers.set(record.uid, record);
}

async function listPioneers(env) {
  if (env.PIONEERS_KV) {
    const list = await env.PIONEERS_KV.list({ prefix: "uid:" });
    const items = [];
    for (const key of list.keys) {
      const raw = await env.PIONEERS_KV.get(key.name);
      if (raw) items.push(JSON.parse(raw));
    }
    return items;
  }
  return Array.from(memoryUsers.values());
}

async function saveU2aPayment(env, paymentId, payload) {
  if (!env.PIONEERS_KV) return;
  await env.PIONEERS_KV.put(`u2a:${paymentId}`, JSON.stringify(payload));
  if (payload.uid) {
    await env.PIONEERS_KV.put(`paid_uid:${payload.uid}`, JSON.stringify(payload));
  }
}

async function listPaidPioneers(env) {
  if (!env.PIONEERS_KV) return [];
  const list = await env.PIONEERS_KV.list({ prefix: "paid_uid:" });
  const items = [];
  for (const key of list.keys) {
    const raw = await env.PIONEERS_KV.get(key.name);
    if (raw) items.push(JSON.parse(raw));
  }
  return items;
}

async function saveA2uPayment(env, paymentId, payload) {
  if (env.PIONEERS_KV) {
    await env.PIONEERS_KV.put(`a2u:${paymentId}`, JSON.stringify(payload));
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (request.method === "GET" && url.pathname === "/health") {
      return jsonResponse({
        ok: true,
        service: "xtb-testnet",
        hasAdminSecret: Boolean(env.ADMIN_SECRET),
        hasPiApiKey: Boolean(env.PI_API_KEY),
        hasKv: Boolean(env.PIONEERS_KV),
      });
    }

    // 1) تسجيل UID للرواد أثناء اختبار Testnet
    if (request.method === "POST" && url.pathname === "/register-uid") {
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ ok: false, error: "Invalid JSON" }, 400);
      }

      const uid = String(body?.uid || "").trim();
      const username = String(body?.username || "").trim();
      if (!uid) {
        return jsonResponse({ ok: false, error: "Missing uid" }, 400);
      }

      const record = {
        uid,
        username,
        updatedAt: new Date().toISOString(),
      };
      await savePioneer(env, record);

      const all = await listPioneers(env);
      return jsonResponse({
        ok: true,
        uid,
        username,
        totalUniqueUids: all.length,
      });
    }

    // عرض قائمة الرواد المسجلين والذين أتموا الدفع (محمية بمفتاح ADMIN_SECRET)
    if (request.method === "GET" && url.pathname === "/api/admin/pioneers") {
      if (!isAuthorizedAdmin(request, env)) {
        return jsonResponse({ ok: false, error: "Unauthorized" }, 401);
      }
      const pioneers = await listPioneers(env);
      const paidPioneers = await listPaidPioneers(env);
      return jsonResponse({
        ok: true,
        count: pioneers.length,
        paidCount: paidPioneers.length,
        pioneers,
        paidPioneers,
      });
    }

    // 2) U2A: موافقة الخادم على الدفعة
    if (request.method === "POST" && url.pathname === "/api/payments/approve") {
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: "Invalid JSON" }, 400);
      }

      const paymentId = body?.paymentId;
      if (!paymentId) {
        return jsonResponse({ error: "Missing paymentId" }, 400);
      }
      if (!env.PI_API_KEY) {
        return jsonResponse({ ok: false, error: "Missing PI_API_KEY secret" }, 500);
      }

      const res = await fetch(`https://api.minepi.com/v2/payments/${paymentId}/approve`, {
        method: "POST",
        headers: {
          Authorization: `Key ${env.PI_API_KEY}`,
          "Content-Type": "application/json",
        },
      });

      const text = await res.text();
      return new Response(text, {
        status: res.status,
        headers: { "Content-Type": "application/json", ...CORS_HEADERS },
      });
    }

    // 3) U2A: إكمال الخادم للدفعة + حفظ التوثيق في KV
    if (request.method === "POST" && url.pathname === "/api/payments/complete") {
      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ error: "Invalid JSON" }, 400);
      }

      const { paymentId, txid, uid, username, amount } = body || {};
      if (!paymentId || !txid) {
        return jsonResponse({ error: "Missing paymentId or txid" }, 400);
      }
      if (!env.PI_API_KEY) {
        return jsonResponse({ ok: false, error: "Missing PI_API_KEY secret" }, 500);
      }

      const res = await fetch(`https://api.minepi.com/v2/payments/${paymentId}/complete`, {
        method: "POST",
        headers: {
          Authorization: `Key ${env.PI_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ txid }),
      });

      const text = await res.text();
      if (res.ok) {
        await saveU2aPayment(env, paymentId, {
          paymentId,
          txid,
          uid: uid ? String(uid).trim() : "",
          username: username ? String(username).trim() : "",
          amount: amount ?? 0.01,
          status: "completed",
          completedAt: new Date().toISOString(),
        });
      }

      return new Response(text, {
        status: res.status,
        headers: { "Content-Type": "application/json", ...CORS_HEADERS },
      });
    }

    // 4) A2U: إنشاء معاملة من التطبيق إلى المستخدم
    if (request.method === "POST" && url.pathname === "/api/a2u/create") {
      if (!isAuthorizedAdmin(request, env)) {
        return jsonResponse({ ok: false, error: "Unauthorized" }, 401);
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ ok: false, error: "Invalid JSON" }, 400);
      }

      const uid = String(body?.uid || "").trim();
      const amount = Number(body?.amount ?? 0.01);
      const memo = String(body?.memo || "XTB Testnet A2U reward");

      if (!uid) {
        return jsonResponse({ ok: false, error: "Missing uid" }, 400);
      }
      if (!env.PI_API_KEY) {
        return jsonResponse({ ok: false, error: "Missing PI_API_KEY secret" }, 500);
      }

      const res = await fetch("https://api.minepi.com/v2/payments", {
        method: "POST",
        headers: {
          Authorization: `Key ${env.PI_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          payment: {
            amount,
            memo,
            metadata: { app: "XTB.testnet", env: "sandbox", type: "a2u" },
            uid,
          },
        }),
      });

      const text = await res.text();
      try {
        const parsed = JSON.parse(text);
        if (parsed?.identifier) {
          await saveA2uPayment(env, parsed.identifier, {
            identifier: parsed.identifier,
            uid,
            amount,
            createdAt: new Date().toISOString(),
            status: "created",
          });
        }
      } catch {
        // تجاهل خطأ التحليل إن لم يكن JSON
      }

      return new Response(text, {
        status: res.status,
        headers: { "Content-Type": "application/json", ...CORS_HEADERS },
      });
    }

    // 5) A2U: تسجيل/إرسال txid بعد تنفيذ التحويل على شبكة Testnet
    if (request.method === "POST" && url.pathname === "/api/a2u/submit") {
      if (!isAuthorizedAdmin(request, env)) {
        return jsonResponse({ ok: false, error: "Unauthorized" }, 401);
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ ok: false, error: "Invalid JSON" }, 400);
      }

      const { paymentId, txid } = body || {};
      if (!paymentId || !txid) {
        return jsonResponse({ ok: false, error: "Missing paymentId or txid" }, 400);
      }
      if (!env.PI_API_KEY) {
        return jsonResponse({ ok: false, error: "Missing PI_API_KEY secret" }, 500);
      }

      const res = await fetch(`https://api.minepi.com/v2/payments/${paymentId}/submit`, {
        method: "POST",
        headers: {
          Authorization: `Key ${env.PI_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ txid }),
      });

      const text = await res.text();
      await saveA2uPayment(env, paymentId, {
        identifier: paymentId,
        txid,
        submittedAt: new Date().toISOString(),
        status: res.ok ? "submitted" : "submit_failed",
      });

      return new Response(text, {
        status: res.status,
        headers: { "Content-Type": "application/json", ...CORS_HEADERS },
      });
    }

    // 6) A2U: إكمال معاملة A2U بعد توفر txid
    if (request.method === "POST" && url.pathname === "/api/a2u/complete") {
      if (!isAuthorizedAdmin(request, env)) {
        return jsonResponse({ ok: false, error: "Unauthorized" }, 401);
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResponse({ ok: false, error: "Invalid JSON" }, 400);
      }

      const { paymentId, txid } = body || {};
      if (!paymentId || !txid) {
        return jsonResponse({ ok: false, error: "Missing paymentId or txid" }, 400);
      }
      if (!env.PI_API_KEY) {
        return jsonResponse({ ok: false, error: "Missing PI_API_KEY secret" }, 500);
      }

      const res = await fetch(`https://api.minepi.com/v2/payments/${paymentId}/complete`, {
        method: "POST",
        headers: {
          Authorization: `Key ${env.PI_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ txid }),
      });

      const text = await res.text();
      await saveA2uPayment(env, paymentId, {
        identifier: paymentId,
        txid,
        completedAt: new Date().toISOString(),
        status: res.ok ? "completed" : "complete_failed",
      });

      return new Response(text, {
        status: res.status,
        headers: { "Content-Type": "application/json", ...CORS_HEADERS },
      });
    }

    if (env.ASSETS?.fetch) {
      return env.ASSETS.fetch(request);
    }

    return jsonResponse({ ok: false, error: "Not Found", path: url.pathname }, 404);
  },
};
