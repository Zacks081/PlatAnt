import { describe, expect, it } from "vitest";

import {
  firstPeriodReserve,
  periodSpending,
  type SpendingInputs,
} from "@/lib/pay-periods/spending";

function summary(changes: Partial<SpendingInputs> = {}) {
  return periodSpending({
    startsOn: "2026-10-15",
    expectedEndOn: "2026-10-30",
    asOf: "2026-10-15",
    nextStart: null,
    received: 900,
    liquid: 900,
    protected: 240,
    missing: 0,
    fixedPaid: 0,
    reconciled: 0,
    categories: [],
    ...changes,
  });
}

const outings = { category_id: null, name: "Salidas", icon: null, planned: 180, spent: 0 };

describe("disponible y topes", () => {
  it("asignar todo deja cero sin asignar y conserva el disponible", () => {
    const result = summary({ categories: [outings, { ...outings, name: "Otros", planned: 480 }] });
    expect(result.available).toBe(660);
    expect(result.unassigned).toBe(0);
    expect(result.daily).toBe(44);
    expect([result.day, result.periodDays]).toEqual([1, 15]);
  });

  it("lo que se aparta para la tarjeta, las deudas y las metas baja el disponible una sola vez", () => {
    const input = summary();
    const result = periodSpending(input, 100, 150, 50);
    expect(result.committed).toBe(240 + 100 + 150 + 50);
    expect(result.available).toBe(660 - 300);
    expect([result.card, result.debts, result.goals]).toEqual([100, 150, 50]);
  });

  it("aportar a una meta no baja el disponible otra vez: sale de la cuenta y deja de apartarse", () => {
    // Antes de aportar: 50 apartados para la meta. Después: 50 menos en la cuenta y nada apartado.
    const before = periodSpending(summary(), 0, 0, 50);
    const after = periodSpending(summary({ liquid: summary().liquid - 50 }), 0, 0, 0);
    expect(after.available).toBe(before.available);
  });

  it("pagar desde una reserva ya cubierta conserva el disponible", () => {
    expect(summary().available).toBe(660);
    expect(summary({ liquid: 660, protected: 0, fixedPaid: 240 }).available).toBe(660);
  });

  it("una reserva parcial y el faltante se descuentan una vez", () => {
    expect(summary({ protected: 100, missing: 140 }).available).toBe(660);
  });

  it("un exceso de categoría no se disfraza de dinero sin asignar", () => {
    const result = summary({ liquid: 680, categories: [{ ...outings, spent: 220 }] });
    expect(result.available).toBe(440);
    expect(result.categories[0].remainder).toBe(-40);
    expect(result.spent).toBe(220);
    expect(result.status).toBe("regular");
  });

  it("el último día, el atraso y los déficits tienen resultados explícitos", () => {
    expect(summary({ asOf: "2026-10-30" }).daily).toBe(660);
    const late = summary({ asOf: "2026-10-31" });
    expect(late.daily).toBeNull();
    expect(late.overdue).toBe(true);
    const deficit = summary({ liquid: 100 });
    expect(deficit.available).toBe(-140);
    expect(deficit.daily).toBe(0);
    expect(deficit.status).toBe("bad");
  });
});

describe("lo separado para tarjeta y deudas en la primera quincena", () => {
  const start = { year: 2026, month: 12, day: 15 };

  it("es lo que dijo, menos lo que ya pagó desde el pago", () => {
    const payments = [
      { amount: 50, paidOn: { year: 2026, month: 12, day: 10 } }, // antes del pago: no cuenta
      { amount: 30, paidOn: { year: 2026, month: 12, day: 18 } },
    ];
    expect(firstPeriodReserve(120, payments, start)).toBe(90);
  });

  it("nunca queda en negativo", () => {
    expect(firstPeriodReserve(40, [{ amount: 100, paidOn: start }], start)).toBe(0);
  });
});
