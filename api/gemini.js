export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Método no permitido" });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: "Falta GEMINI_API_KEY en Vercel" });
  }

  try {
    const { prompt, mode, language } = req.body || {};
    if (!prompt || !String(prompt).trim()) {
      return res.status(400).json({ error: "Escribe un texto o consulta primero" });
    }

    const instruction =
      mode === "tutor"
        ? `Eres un tutor de inglés y estudio. Responde de forma clara y útil en ${language || "español"} o inglés según corresponda.`
        : `Evalúa el siguiente texto para práctica de IELTS / escritura y da retroalimentación clara, puntaje estimado y sugerencias de mejora.`;

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [{ text: `${instruction}\n\nTexto:\n${prompt}` }]
            }
          ]
        })
      }
    );

    const data = await response.json();
    if (!response.ok) {
      return res.status(response.status).json({
        error: data?.error?.message || "Error al consultar la API de Gemini"
      });
    }

    const text =
      data?.candidates?.[0]?.content?.parts
        ?.map((part) => part.text || "")
        .join("")
        .trim() || "Sin respuesta generada.";

    return res.status(200).json({ text });
  } catch (err) {
    return res.status(500).json({ error: err.message || "Error interno del servidor" });
  }
}
