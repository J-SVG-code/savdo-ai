module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: "Falta configurar GEMINI_API_KEY en Vercel" });
  }

  const {
    mode,
    lang = "uz",
    ieltsTask,
    ieltsEssay,
    quizExamType,
    quizTopic,
    tutorMode,
    tutorInput
  } = req.body || {};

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
    prompt = `You are an official IELTS examiner. Evaluate the following ${ieltsTask} submission:\n\n"${ieltsEssay}"\n\nWrite ALL headings, explanations, and feedback strictly in ${targetLang} (keep only short English quotes/corrections from the essay). Include:\n1. Estimated Overall Band Score (0.0-9.0) and breakdown (Task Response/Achievement, Coherence & Cohesion, Lexical Resource, Grammar).\n2. Top 3-5 exact mistakes and how to fix them.\n3. A higher-band improved version of key sentences.`;
  } else if (mode === "quiz") {
    isJson = true;
    const level = quizExamType === "hard" ? "hard/olympiad" : "standard university entrance or professional exam (DTM/UNT/ORT)";
    prompt = `Create 5 multiple-choice questions at ${level} difficulty about: "${quizTopic}". Write ALL questions, options, and short explanations strictly in ${targetLang}. Return ONLY valid JSON with this exact structure: {"questions":[{"question":"...","options":["A","B","C","D"],"correctIndex":0,"explanation":"..."}]}`;
  } else if (mode === "tutor") {
    if (tutorMode === "economy") {
      prompt = `You are an expert economist, accountant, and business advisor. Help the user with this economic, financial, business, or accounting task/question. Give clear numbers, formulas, practical steps, and actionable recommendations strictly in ${targetLang}:\n\n"${tutorInput}"`;
    } else if (tutorMode === "referat") {
      prompt = `Write a well-structured, ready-to-use document (Referat, essay, formal letter, report, or CV) for the following request. Write strictly in ${targetLang} (unless the user explicitly asks to write or translate into another language):\n\n"${tutorInput}"`;
    } else if (tutorMode === "summary") {
      prompt = `Summarize, organize, or translate the following text clearly with key takeaways strictly in ${targetLang} (unless translation into a specific language is requested):\n\n"${tutorInput}"`;
    } else if (tutorMode === "explain") {
      prompt = `Solve or explain this academic, math, science, or logic problem step-by-step clearly for the user, strictly in ${targetLang}:\n\n"${tutorInput}"`;
    } else {
      prompt = `You are a versatile, practical AI assistant for education, economics, work, and daily tasks. Answer the user's request clearly, completely, and practically strictly in ${targetLang}:\n\n"${tutorInput}"`;
    }
  } else {
    return res.status(400).json({ error: "Invalid mode" });
  }

  const body = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: isJson ? { responseMimeType: "application/json" } : {}
  };

  const models = ["gemini-3.5-flash-lite", "gemini-2.5-flash-lite"];
  let lastError = "No response from AI";

  for (const model of models) {
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body)
        }
      );

      const data = await response.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;

      if (text) {
        if (isJson) {
          const clean = text.replace(/```json|```/g, "").trim();
          const parsed = JSON.parse(clean);
          return res.status(200).json({ questions: parsed.questions, creditsLeft: 3 });
        }
        return res.status(200).json({ output: text, creditsLeft: 3 });
      }

      lastError = data?.error?.message || lastError;
      if (response.status !== 503 && response.status !== 429) {
        break;
      }
    } catch (err) {
      lastError = err.message;
    }
  }

  return res.status(500).json({ error: lastError });
};
