import crypto from "node:crypto";

const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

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
  if (!REDIS_URL || !REDIS_TOKEN) return res.status(500).json({ error: "Falta conectar Redis en Vercel" });

  const { initData, userId: rawUserId, referrerId, mode, lang = "uz", ieltsTask, ieltsEssay, quizExamType, quizTopic, tutorMode, tutorInput } = req.body || {};

  const userId = extractUserId(initData, rawUserId);
  if (!userId) return res.status(401).json({ error: "Foydalanuvchi aniqlanmadi" });

  const creditKey = `user:${userId}:credits`;
  const isNew = await redis(["SET", creditKey, "3", "NX"]);
  if (isNew === "OK" && referrerId && String(referrerId) !== userId) {
    await redis(["SET", `user:${referrerId}:credits`, "3", "NX"]);
    await redis(["INCRBY", `user:${referrerId}:credits`, "5"]);
  }

  const currentCredits = Number((await redis(["GET", creditKey])) ?? 0);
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
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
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

    const creditsLeft = await redis(["DECR", creditKey]);

    if (isJson) {
      const parsed = JSON.parse(text);
      return res.status(200).json({ questions: parsed.questions, creditsLeft });
    }
    return res.status(200).json({ output: text, creditsLeft });
  } catch (err) {
    return res.status(500).json({ error: "AI error: " + err.message });
  }
}
