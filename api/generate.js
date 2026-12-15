module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: "Falta configurar GEMINI_API_KEY en Vercel" });
  }

  const { mode, lang = "uz", ieltsTask, ieltsEssay, quizExamType, quizTopic, tutorMode, tutorInput } = req.body || {};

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
    const body = {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: isJson ? { responseMimeType: "application/json" } : {}
    };

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      }
    );

    const data = await response.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) {
      return res.status(500).json({ error: data?.error?.message || "No response from AI" });
    }

    if (isJson) {
      const parsed = JSON.parse(text);
      return res.status(200).json({ questions: parsed.questions, creditsLeft: 3 });
    }

    return res.status(200).json({ output: text, creditsLeft: 3 });
  } catch (err) {
    return res.status(500).json({ error: "AI error: " + err.message });
  }
};
