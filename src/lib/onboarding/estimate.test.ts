import { describe, expect, it } from "vitest";

import {
  DEFAULT_MONTHLY_RATE,
  goalMonthlyContribution,
  planMonthlyPayment,
  resolveCardRate,
} from "./estimate";

describe("tasa de la tarjeta", () => {
  it("sin tasa: 3 % mensual, marcada como estimada", () => {
    expect(resolveCardRate(null)).toEqual({ monthlyRate: 3, isEstimated: true });
    expect(DEFAULT_MONTHLY_RATE).toBe(3);
  });

  it("con tasa: la del usuario, sin marca de estimada", () => {
    expect(resolveCardRate(2.1)).toEqual({ monthlyRate: 2.1, isEstimated: false });
  });

  it("una tasa de 0 es una tasa real, no «no la sé»", () => {
    expect(resolveCardRate(0)).toEqual({ monthlyRate: 0, isEstimated: false });
  });

  it("escribir justo 3 no la vuelve estimada", () => {
    expect(resolveCardRate(3)).toEqual({ monthlyRate: 3, isEstimated: false });
  });
});

describe("cuota de lo que se debe en la tarjeta", () => {
  it("un avance paga capital más el interés del mes, aunque sea a una cuota", () => {
    // El caso del usuario de prueba de Santiago: 2.303.707 en 20 cuotas al 3 %.
    expect(
      planMonthlyPayment({ kind: "advance", principal: 2_303_707, installmentsCount: 20 }, 3),
    ).toBe(115_186 + 69_111);
    expect(
      planMonthlyPayment({ kind: "advance", principal: 100_000, installmentsCount: 1 }, 3),
    ).toBe(103_000);
  });

  it("una compra a varias cuotas paga interés; a una sola cuota, no", () => {
    expect(
      planMonthlyPayment({ kind: "purchase", principal: 140_000, installmentsCount: 2 }, 3),
    ).toBe(70_000 + 4_200);
    expect(
      planMonthlyPayment({ kind: "purchase", principal: 250_000, installmentsCount: 1 }, 3),
    ).toBe(250_000);
  });

  it("un plan mensual es su valor, sin intereses", () => {
    expect(
      planMonthlyPayment({ kind: "subscription", principal: 70_000, installmentsCount: 1 }, 3),
    ).toBe(70_000);
  });

  it("usa la tasa que tenga la tarjeta, y con 0 % no suma interés", () => {
    const plan = { kind: "advance" as const, principal: 1_000_000, installmentsCount: 10 };
    expect(planMonthlyPayment(plan, 2.15)).toBe(100_000 + 21_500);
    expect(planMonthlyPayment(plan, 0)).toBe(100_000);
  });

  it("redondea el capital hacia arriba y el interés al peso más cercano", () => {
    expect(
      planMonthlyPayment({ kind: "purchase", principal: 100_000, installmentsCount: 3 }, 2.5),
    ).toBe(33_334 + 2_500);
    expect(
      Number.isInteger(
        planMonthlyPayment({ kind: "advance", principal: 333_333, installmentsCount: 7 }, 2.17),
      ),
    ).toBe(true);
  });
});

describe("aporte a la meta", () => {
  const base = { targetAmount: 3_000_000, today: { year: 2026, month: 11 } };

  it("reparte el valor entre los meses que faltan, redondeando hacia arriba", () => {
    expect(goalMonthlyContribution({ ...base, target: { year: 2027, month: 12 } })).toBe(230_770); // 13 meses
  });

  it("si la fecha es este mes o ya pasó, toma un mes", () => {
    for (const target of [
      { year: 2026, month: 11 },
      { year: 2026, month: 5 },
    ]) {
      expect(goalMonthlyContribution({ ...base, target })).toBe(3_000_000);
    }
  });
});
