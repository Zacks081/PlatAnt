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

type Part = {
  text?: string;
  thought?: boolean;
  functionCall?: { name: string; args?: Record<string, unknown> };
  functionResponse?: { name: string; response: Record<string, unknown> };
};
export type Content = { role: "user" | "model"; parts: Part[] };

/** Una cuenta que la IA le puede pedir a la app. `run` la hace y devuelve las cifras escritas. */
export type Tool = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  run: (args: Record<string, unknown>) => Promise<unknown>;
};

/** Cuántas veces puede pedir cuentas la IA antes de responder. */
const MAX_TOOL_ROUNDS = 3;

async function request(system: string, contents: Content[], tools: readonly Tool[]) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new AssistantError("config");

  let response!: Response;
  // Si Google está saturado (503), se reintenta una vez tras una pausa corta.
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 2000));
    try {
      response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel())}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents,
            ...(tools.length > 0 && {
              tools: [
                {
                  functionDeclarations: tools.map(({ name, description, parameters }) => ({
                    name,
                    description,
                    parameters,
                  })),
                },
              ],
            }),
            generationConfig: { temperature: 0.6 },
          }),
          // Con Google cargado, Hydrogen puede tardar más de medio minuto.
          signal: AbortSignal.timeout(60_000),
        },
      );
    } catch (cause) {
      console.warn("Gemini no contestó:", cause instanceof Error ? cause.name : cause);
      throw new AssistantError("unavailable");
    }
    if (response.status !== 503) break;
  }
  if (response.status === 429) {
    console.warn("Gemini respondió 429: se pasó la cuota del plan.");
    throw new AssistantError("limit");
  }
  if (!response.ok) {
    // Solo el código y el mensaje de Google, que no llevan la clave ni datos del usuario.
    const detail = await response.text().catch(() => "");
    console.warn(`Gemini respondió ${response.status}:`, detail.slice(0, 300));
    throw new AssistantError("unavailable");
  }

  const data = (await response.json().catch(() => null)) as {
    candidates?: { content?: { parts?: Part[] } }[];
  } | null;
  // Se devuelve tal cual (con sus firmas internas): Gemini las pide de vuelta al seguir la charla.
  return { role: "model" as const, parts: data?.candidates?.[0]?.content?.parts ?? [] };
}

/**
 * Una conversación con Gemini. Si pide una cuenta, la app la hace y se la devuelve, hasta que
 * responda con texto. La clave solo existe en el servidor y nunca sale en la respuesta.
 */
export async function converse(
  system: string,
  contents: Content[],
  tools: readonly Tool[] = [],
): Promise<string> {
  const history = [...contents];
  for (let round = 0; ; round++) {
    const content = await request(system, history, round < MAX_TOOL_ROUNDS ? tools : []);
    const calls = content.parts.flatMap((part) => (part.functionCall ? [part.functionCall] : []));
    if (calls.length === 0) {
      const text = content.parts
        .filter((part) => !part.thought)
        .map((part) => part.text ?? "")
        .join("")
        .trim();
      if (!text) throw new AssistantError("unavailable");
      return text;
    }
    if (round >= MAX_TOOL_ROUNDS) throw new AssistantError("unavailable");
    history.push(content);
    const parts = await Promise.all(
      calls.map(async (call) => {
        const tool = tools.find((item) => item.name === call.name);
        const result = tool ? await tool.run(call.args ?? {}) : { error: "Esa cuenta no existe." };
        return { functionResponse: { name: call.name, response: { result } } };
      }),
    );
    history.push({ role: "user", parts });
  }
}

/** Pide un texto suelto a Gemini, sin charla previa ni cuentas. */
export function generateText(system: string, prompt: string): Promise<string> {
  return converse(system, [{ role: "user", parts: [{ text: prompt }] }]);
}
