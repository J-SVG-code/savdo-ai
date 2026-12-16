import crypto from "node:crypto";
import { createClient } from "redis";

const BOT_TOKEN = (process.env.TELEGRAM_BOT_TOKEN || "").trim();

const PACKS = {
  starter: { title: "30 AI Kredit", description: "Savdo AI — 30 ta so'rov", stars: 50, credits: 30 },
  popular: { title: "100 AI Kredit", description: "Savdo AI — 100 ta so'rov (IELTS/DTM)", stars: 120, credits: 100 },
  pro: { title: "300 AI Kredit", description: "Savdo AI — 300 ta intensiv so'rov", stars: 250, credits: 300 }
};

let client;
async function getRedis() {
  if (!client) {
    client = createClient({ url: process.env.REDIS_URL });
    client.on("error", (err) => console.error("Redis error:", err));
    await client.connect();
  } else if (!client.isOpen) {
    await client.connect();
  }
  return client;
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
  if (req.method === "GET") {
    const info = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/getWebhookInfo`).then(x => x.json());
    return res.status(200).json({ hasToken: Boolean(BOT_TOKEN), webhook: info.result || info });
  }
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : (req.body || {});
  const r = await getRedis();

  if (body.message?.text?.trim().startsWith("/start")) {
    const chatId = body.message.chat.id;
    const fromId = String(body.message.from.id);
    const parts = body.message.text.trim().split(/\s+/);
    const ref = parts[1] ? String(parts[1]) : null;

    try {
      const creditKey = `user:${fromId}:credits`;
      const isNew = await r.set(creditKey, "3", { NX: true });
      if (isNew === "OK" && ref && ref !== fromId) {
        await r.set(`user:${ref}:credits`, "3", { NX: true });
        await r.incrBy(`user:${ref}:credits`, 5);
      }
    } catch (e) {
      console.error("Redis start error:", e);
    }

    const sendRes = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: "👋 Salom! Savdo AI — o'qish, IELTS, testlar va biznes uchun universal AI yordamchi.\n\n🎁 Sizda 3 ta bepul kredit bor!\n\n👇 Boshlash uchun tugmani bosing:",
        reply_markup: {
          inline_keyboard: [[
            { text: "🚀 Savdo AI ni ochish", web_app: { url: "https://savdo-ai-sepia.vercel.app" } }
          ]]
        }
      })
    }).then(x => x.json());

    return res.status(200).json({ ok: true, tg: sendRes });
  }

  if (body.pre_checkout_query) {
    await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/answerPreCheckoutQuery`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pre_checkout_query_id: body.pre_checkout_query.id, ok: true })
    });
    return res.status(200).json({ ok: true });
  }

  if (body.message?.successful_payment) {
    const payment = body.message.successful_payment;
    const payload = JSON.parse(payment.invoice_payload || "{}");
    if (payload.userId && payload.credits) {
      const creditKey = `user:${payload.userId}:credits`;
      await r.set(creditKey, "0", { NX: true });
      await r.incrBy(creditKey, Number(payload.credits));
    }
    return res.status(200).json({ ok: true });
  }

  const userId = extractUserId(body.initData, body.userId);
  if (!userId) return res.status(401).json({ error: "Foydalanuvchi aniqlanmadi" });

  const creditKey = `user:${userId}:credits`;
  const isNew = await r.set(creditKey, "3", { NX: true });
  if (isNew === "OK" && body.referrerId && String(body.referrerId) !== userId) {
    await r.set(`user:${body.referrerId}:credits`, "3", { NX: true });
    await r.incrBy(`user:${body.referrerId}:credits`, 5);
  }

  if (body.action === "balance") {
    const credits = Number((await r.get(creditKey)) ?? 3);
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
