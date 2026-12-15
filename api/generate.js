import crypto from "node:crypto";
import { createClient } from "redis";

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
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  if (initData && botToken) {
    const params = new URLSearchParams(initData);
    const hash = params.get("hash");
    params.delete("hash");
    const checkString = [...params.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join("\n");
    const secret = crypto.createHmac("sha256", "WebAppData").update(botToken).digest();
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

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return res.status(500).json({ error: "Falta GEMINI_API_KEY en Vercel" });
  if (!process.env.REDIS_URL) return res.status(500).json({ error: "Falta REDIS_URL en Vercel" });

  const { initData, userId: rawUserId, referrerId, mode, lang = "uz", ieltsTask, ieltsEssay, quizExamType, quizTopic, tutorMode, tutorInput } = req.body || {};

  const userId = extractUserId(initData, rawUserId);
  if (!userId) return res.status(401).json({ error: "Foydalanuvchi aniqlanmadi" });

  const r = await getRedis();
  const creditKey = `user:${userId}:credits`;
  const isNew = await r.set(creditKey, "3", { NX: true });
  if (isNew === "OK" && referrerId && String(referrerId) !== userId) {
    await r.set(`user:${referrerId}:credits`, "3", { NX: true });
    await r.incrBy(`user:${referrerId}:credits`, 5);
  }

  const currentCredits = Number((await r.get(creditKey)) ?? 0);
  if (currentCredits <= 0) {
    return res.status(402).json({
      error: "Kreditlar tugadi! Do'stingizni taklif qiling (+5) yoki ⭐ PRO oling.",
      creditsLeft: 0
    });
  }

  const langNames = {
    uz: "Uzbek (Latin script)",
    ru: "Russian",
    kk: "Kazakh",
    ky: "Kyrgyz",
    tg: "Tajik",
    en: "English",
    es: "Spanish"
  };
  const targetLang = langNames[lang] || "Uzbek (Latin script)";

  let prompt = "";
  let isJson = false;

  if (mode === "ielts") {
    prompt = `You are an official IELTS examiner. Evaluate the following ${ieltsTask} submission:\n\n"${ieltsEssay}"\n\nRespond strictly in ${targetLang} (except English quotes/corrections from the essay). Include:\n1. Estimated Overall Band Score (0.0-9.0) and breakdown (Task Response/Achievement, Coherence & Cohesion, Lexical Resource, Grammar).\n2. Top 3-5 exact mistakes and how to fix them.\n3. A higher-band improved version of the key sentences.`;
  } else if (mode === "quiz") {
    isJson = true;
    const level = quizExamType === "hard" ? "hard/olympiad" : "standard university entrance exam (DTM/UNT/ORT)";
    prompt = `Create 5 multiple-choice questions at ${level} difficulty about: "${quizTopic}". Write all questions, options, and short explanations strictly in ${targetLang}. Return ONLY valid JSON with this exact structure: {"questions":[{"question":"...","options":["A","B","C","D"],"correctIndex":0,"explanation":"..."}]}`;
  } else if (mode === "tutor") {
    if (tutorMode === "referat") {
      prompt = `Write a well-structured university Referat / Research paper outline and full introduction + main body sections on: "${tutorInput}". Write strictly in ${targetLang}.`;
    } else if (tutorMode === "summary") {
      prompt = `Summarize these study notes into clear bullet points and key exam takeaways strictly in ${targetLang}:\n\n"${tutorInput}"`;
    } else {
      prompt = `Solve or explain this problem step-by-step clearly for a student, strictly in ${targetLang}:\n\n"${tutorInput}"`;
    }
  } else {
    return res.status(400).json({ error: "Invalid mode" });
  }

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: isJson ? { responseMimeType: "application/json" } : {}
        })
      }
    );

    const data = await response.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) return res.status(500).json({ error: data?.error?.message || "No response from AI" });

    const creditsLeft = await r.decr(creditKey);

    if (isJson) {
      const parsed = JSON.parse(text);
      return res.status(200).json({ questions: parsed.questions, creditsLeft });
    }
    return res.status(200).json({ output: text, creditsLeft });
  } catch (err) {
    return res.status(500).json({ error: "AI error: " + err.message });
  }
}
