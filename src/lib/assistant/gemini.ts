import "server-only";

/** Por qué no hubo respuesta: el servicio está caído, se pasó un límite o falta configurarlo. */
export class AssistantError extends Error {
  constructor(readonly reason: "unavailable" | "limit" | "config") {
    super(`El asistente no respondió (${reason}).`);
  }
}

const DEFAULT_MODEL = "gemini-4-hydrogen";

/** El modelo se cambia con GEMINI_MODEL, sin tocar código. */
export const geminiModel = () => process.env.GEMINI_MODEL || DEFAULT_MODEL;

/** Pide un texto a Gemini. La clave solo existe en el servidor y nunca sale en la respuesta. */
export async function generateText(system: string, prompt: string): Promise<string> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new AssistantError("config");

  let response: Response;
  try {
    response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel())}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.6 },
        }),
        signal: AbortSignal.timeout(30_000),
      },
    );
  } catch {
    throw new AssistantError("unavailable");
  }
  if (response.status === 429) throw new AssistantError("limit");
  if (!response.ok) throw new AssistantError("unavailable");

  const data = (await response.json().catch(() => null)) as {
    candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
  } | null;
  const text = (data?.candidates?.[0]?.content?.parts ?? [])
    .filter((part) => !part.thought)
    .map((part) => part.text ?? "")
    .join("")
    .trim();
  if (!text) throw new AssistantError("unavailable");
  return text;
}
