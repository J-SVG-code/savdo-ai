import crypto from "node:crypto";

const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;

const PACKS = {
  starter: { title: "30 AI Kredit", description: "Savdo AI — 30 ta so'rov", stars: 50, credits: 30 },
  popular: { title: "100 AI Kredit", description: "Savdo AI — 100 ta so'rov (IELTS/DTM)", stars: 120, credits: 100 },
  pro: { title: "300 AI Kredit", description: "Savdo AI — 300 ta intensiv so'rov", stars: 250, credits: 300 }
};

async function redis(cmd) {
  const res = await fetch(REDIS_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${REDIS_TOKEN}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(cmd)
  });
  const data = await res.json();
  return data.result;
}

function extractUserId(initData, fallbackId) {
  if (initData && BOT_TOKEN) {
    const params = new URLSearchParams(initData);
    const hash = params.get("hash");
    params.delete("hash");
    const checkString = [...params.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join("\n");
    const secret = crypto.createHmac("sha256", "WebAppData").update(BOT_TOKEN).digest();
    const expected = crypto.createHmac("sha256", secret).update(checkString).digest("hex");
    if (hash === expected) {
      const user = JSON.parse(params.get("user") || "{}");
      if (user.id) return String(user.id);
    }
  }
  return fallbackId ? String(fallbackId) : null;
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const body = req.body || {};

  // 1. Webhook automático de Telegram Stars (Pre-checkout)
  if (body.pre_checkout_query) {
    await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/answerPreCheckoutQuery`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pre_checkout_query_id: body.pre_checkout_query.id, ok: true })
    });
    return res.status(200).json({ ok: true });
  }

  // 2. Webhook automático de Telegram Stars (Pago completado)
  if (body.message?.successful_payment) {
    const payment = body.message.successful_payment;
    const payload = JSON.parse(payment.invoice_payload || "{}");
    if (payload.userId && payload.credits) {
      const creditKey = `user:${payload.userId}:credits`;
      await redis(["SET", creditKey, "0", "NX"]);
      await redis(["INCRBY", creditKey, String(payload.credits)]);
    }
    return res.status(200).json({ ok: true });
  }

  // 3. Llamadas desde la Mini App (saldo o enlace de pago)
  const userId = extractUserId(body.initData, body.userId);
  if (!userId) return res.status(401).json({ error: "Foydalanuvchi aniqlanmadi" });

  const creditKey = `user:${userId}:credits`;
  const isNew = await redis(["SET", creditKey, "3", "NX"]);
  if (isNew === "OK" && body.referrerId && String(body.referrerId) !== userId) {
    await redis(["SET", `user:${body.referrerId}:credits`, "3", "NX"]);
    await redis(["INCRBY", `user:${body.referrerId}:credits`, "5"]);
  }

  if (body.action === "balance") {
    const credits = Number((await redis(["GET", creditKey])) ?? 3);
    return res.status(200).json({ credits });
  }

  if (body.action === "invoice") {
    const pack = PACKS[body.pack] || PACKS.popular;
    const tgRes = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/createInvoiceLink`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: pack.title,
        description: pack.description,
        payload: JSON.stringify({ userId, credits: pack.credits }),
        provider_token: "",
        currency: "XTR",
        prices: [{ label: pack.title, amount: pack.stars }]
      })
    });
    const tgData = await tgRes.json();
    if (!tgData.ok) return res.status(500).json({ error: tgData.description || "Invoice error" });
    return res.status(200).json({ invoiceUrl: tgData.result });
  }

  return res.status(400).json({ error: "Invalid action" });
}
