import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { AssistantError, generateText } = await import("./gemini");

const reply = (status: number, body: unknown = {}) =>
  vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status }));

beforeEach(() => {
  vi.stubEnv("GEMINI_API_KEY", "clave-de-prueba");
  vi.stubEnv("GEMINI_MODEL", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const reason = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error) => (error instanceof AssistantError ? error.reason : "otro"),
  );

describe("conexión con Gemini", () => {
  it("devuelve el texto sin el razonamiento interno, con el modelo de la variable", async () => {
    vi.stubEnv("GEMINI_MODEL", "gemini-3.8-flash");
    const fetch = reply(200, {
      candidates: [
        { content: { parts: [{ text: "pensando", thought: true }, { text: " Hola " }] } },
      ],
    });
    vi.stubGlobal("fetch", fetch);
    expect(await generateText("sistema", "pregunta")).toBe("Hola");
    expect(String(fetch.mock.calls[0][0])).toContain("/models/gemini-3.8-flash:generateContent");
  });

  it("distingue el límite de uso de una caída del servicio", async () => {
    vi.stubGlobal("fetch", reply(429));
    expect(await reason(generateText("s", "p"))).toBe("limit");
    vi.stubGlobal("fetch", reply(503));
    expect(await reason(generateText("s", "p"))).toBe("unavailable");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new Error("sin red"))),
    );
    expect(await reason(generateText("s", "p"))).toBe("unavailable");
    vi.stubGlobal("fetch", reply(200, { candidates: [] }));
    expect(await reason(generateText("s", "p"))).toBe("unavailable");
  });

  it("sin clave no llama a nadie", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    const fetch = reply(200);
    vi.stubGlobal("fetch", fetch);
    expect(await reason(generateText("s", "p"))).toBe("config");
    expect(fetch).not.toHaveBeenCalled();
  });
});
