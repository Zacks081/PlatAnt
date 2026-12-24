import { describe, expect, it } from "vitest";

import { parseIsoDate, type CalendarDate } from "@/lib/dates";

import { buildSummary, insightAction, unknownAmounts, type SummaryInput } from "./summary";

const d = (text: string) => parseIsoDate(text) as CalendarDate;
const period: NonNullable<SummaryInput["period"]> = {
  day: 7,
  periodDays: 15,
  received: 1_400_000,
  available: 384_000,
  daily: 48_000,
  spent: 386_000,
  protected: 350_000,
  missing: 100_000,
  card: 180_000,
  debts: 0,
  goals: 50_000,
  reconciled: -20_000,
  status: "good",
  categories: [
    { name: "Domicilios", planned: 80_000, spent: 86_000 },
    { name: "Mercado", planned: 300_000, spent: 120_000 },
    { name: "Salud", planned: null, spent: 0 },
  ],
};
const input = (overrides: Partial<SummaryInput> = {}): SummaryInput => ({
  today: d("2026-12-21"),
  currency: "COP",
  name: "Santiago Vélez",
  balances: { account: 1_012_000, cash: 64_000 },
  nextPay: { date: d("2026-12-30"), days: 9 },
  period,
  goals: [{ name: "Viaje", target: 1_200_000, saved: 300_000, reserve: 50_000 }],
  alerts: [],
  ...overrides,
});

describe("resumen para el asistente", () => {
  it("con datos completos lleva las cifras de la app, escritas como en la app", () => {
    const { facts, amounts } = buildSummary(input());
    expect(facts.hoy).toBe("lunes 21 de diciembre");
    expect(facts.plata.total).toBe("$1.076.000");
    expect(facts.quincena?.libreParaGastarHoy).toBe("$48.000");
    expect(facts.quincena?.categorias).toEqual([
      {
        nombre: "Domicilios",
        gastado: "$86.000",
        presupuesto: "$80.000",
        quedaDelPresupuesto: "$0",
        seSalioDelPresupuestoPor: "$6.000",
      },
      {
        nombre: "Mercado",
        gastado: "$120.000",
        presupuesto: "$300.000",
        quedaDelPresupuesto: "$180.000",
        seSalioDelPresupuestoPor: null,
      },
    ]);
    expect(amounts.has("$86.000")).toBe(true);
    expect(amounts.has("$6.000")).toBe(true);
  });

  it("distingue lo ya ahorrado de una meta del aporte que falta, y deja la diferencia sin dueño", () => {
    const { facts } = buildSummary(input());
    expect(facts.metas).toEqual([
      {
        nombre: "Viaje",
        objetivo: "$1.200.000",
        yaAhorrado: "$300.000",
        aporteQueFaltaEstaQuincena: "$50.000",
      },
    ]);
    expect(facts.quincena?.diferenciasDeSaldoSinRegistrar).toEqual({
      entroSinRegistrar: null,
      salioSinRegistrar: "$20.000",
    });
  });

  it("lleva los gastos hormiga de la quincena, y sus cifras se pueden mencionar", () => {
    const ants = {
      total: 74_000,
      count: 15,
      categories: [
        { name: "Domicilios", count: 6, amount: 36_000 },
        { name: "Café", count: 9, amount: 38_000 },
      ],
    };
    const { facts, amounts } = buildSummary(input({ ants }));
    expect(facts.gastosHormigaDeLaQuincena).toEqual({
      total: "$74.000",
      compras: 15,
      porCategoria: [
        { categoria: "Domicilios", veces: 6, total: "$36.000" },
        { categoria: "Café", veces: 9, total: "$38.000" },
      ],
    });
    expect(amounts.has("$36.000")).toBe(true);
    const none = { total: 0, count: 0, categories: [] };
    expect(buildSummary(input({ ants: none })).facts.gastosHormigaDeLaQuincena).toBeNull();
  });

  it("con datos mínimos, sin quincena ni metas, sigue armándose", () => {
    const { facts } = buildSummary(
      input({ period: null, goals: [], balances: { account: 0, cash: 0 } }),
    );
    expect(facts.quincena).toBeNull();
    expect(facts.metas).toEqual([]);
    expect(facts.plata.total).toBe("$0");
  });

  it("sin movimientos no lista categorías vacías sin tope", () => {
    const empty = { ...period, spent: 0, categories: [{ name: "Salud", planned: null, spent: 0 }] };
    expect(buildSummary(input({ period: empty })).facts.quincena?.categorias).toEqual([]);
  });

  it("no incluye el nombre completo ni nada que no sean totales", () => {
    const text = JSON.stringify(buildSummary(input()).facts);
    expect(text).toContain('"nombre":"Santiago"');
    expect(text).not.toContain("Vélez");
    expect(text).not.toMatch(/@|descripci/i);
  });
});

describe("cifras del texto de la IA", () => {
  const { amounts } = buildSummary(input());
  it("acepta las del resumen y detecta las inventadas", () => {
    expect(unknownAmounts("Llevas **$386.000** y te quedan **$ 384.000**.", amounts)).toEqual([]);
    expect(unknownAmounts("Ahorra **$40.000** esta semana.", amounts)).toEqual(["$40.000"]);
  });
});

describe("un consejo por día", () => {
  const now = new Date("2026-12-21T15:00:00Z");
  const row = (status: "pending" | "ready" | "failed", minutesAgo: number) => ({
    on_date: "2026-12-21",
    status,
    updated_at: new Date(now.getTime() - minutesAgo * 60_000).toISOString(),
  });
  it("lo pide solo si no existe; si ya está, lo muestra", () => {
    expect(insightAction(null, now)).toBe("create");
    expect(insightAction(row("ready", 600), now)).toBe("show");
  });
  it("si otra visita lo está pidiendo, espera; si se quedó colgado, lo vuelve a pedir", () => {
    expect(insightAction(row("pending", 0.5), now)).toBe("wait");
    expect(insightAction(row("pending", 5), now)).toBe("retry");
  });
  it("si Gemini falló, no insiste en cada visita: reintenta pasada media hora", () => {
    expect(insightAction(row("failed", 10), now)).toBe("skip");
    expect(insightAction(row("failed", 45), now)).toBe("retry");
  });
});
