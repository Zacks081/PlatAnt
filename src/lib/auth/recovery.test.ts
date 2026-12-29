import { describe, expect, it } from "vitest";

import { isRecentRecovery } from "./recovery";

const now = Date.parse("2026-12-29T15:00:00Z");
const ago = (minutes: number) => now / 1000 - minutes * 60;

describe("isRecentRecovery", () => {
  it("solo vale una sesión abierta con el enlace, y por quince minutos", () => {
    const session = (method: string, minutes: number) => ({
      amr: [{ method, timestamp: ago(minutes) }],
    });
    expect(isRecentRecovery(session("recovery", 14), now)).toBe(true);
    expect(isRecentRecovery(session("recovery", 16), now)).toBe(false);
    expect(isRecentRecovery(session("password", 1), now)).toBe(false);
  });

  it("sin datos o con datos raros, no", () => {
    for (const claims of [null, undefined, {}, { amr: ["recovery"] }, { amr: [null] }]) {
      expect(isRecentRecovery(claims, now)).toBe(false);
    }
  });
});
