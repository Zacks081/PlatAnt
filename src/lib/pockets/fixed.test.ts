import { describe, expect, it } from "vitest";

import {
  fixedPayment,
  matchPendingPayment,
  nextDueDate,
  pocketActionFromSlug,
  pocketDue,
  pocketMovementLabel,
  pocketProgress,
  quincenaPocketTotals,
} from "./fixed";

describe("bolsillo de un gasto fijo", () => {
  it("cuánto falta, si alcanza y qué tan lleno está", () => {
    expect(pocketProgress(60_000, 120_000)).toEqual({ missing: 60_000, ready: false, filled: 0.5 });
    expect(pocketProgress(130_000, 120_000)).toEqual({ missing: 0, ready: true, filled: 1 });
    expect(pocketProgress(-10_000, 120_000)).toEqual({
      missing: 130_000,
      ready: false,
      filled: 0,
    });
  });

  it("el próximo vencimiento: este mes si no ha pasado, si no el siguiente", () => {
    const today = { year: 2026, month: 11, day: 19 };
    expect(nextDueDate(today, 30)).toEqual({ year: 2026, month: 11, day: 30 });
    expect(nextDueDate(today, 19)).toEqual({ year: 2026, month: 11, day: 19 });
    expect(nextDueDate(today, 5)).toEqual({ year: 2026, month: 12, day: 5 });
    // Un gasto del 31 en febrero vence el último día.
    expect(nextDueDate({ year: 2027, month: 2, day: 1 }, 31)).toEqual({
      year: 2027,
      month: 2,
      day: 28,
    });
  });

  it("da prioridad al vencimiento pendiente aunque haya otro pagado este mes", () => {
    expect(
      pocketDue({ year: 2026, month: 11, day: 22 }, 20, {
        unpaidDueOn: "2026-11-20",
        lastPaymentOn: "2026-11-02",
      }),
    ).toEqual({ dueOn: "2026-11-20", paidThisMonth: false });
  });

  it("las acciones por su nombre en la dirección", () => {
    expect(pocketActionFromSlug("separar")).toBe("in");
    expect(pocketActionFromSlug("sacar")).toBe("out");
    expect(pocketActionFromSlug("pagar")).toBe("pay");
    expect(pocketActionFromSlug("toString")).toBeNull();
  });
});

describe("totales de la quincena con bolsillos", () => {
  it("en bolsillos y falta cuentan lo pendiente; pagado, lo pagado", () => {
    expect(
      quincenaPocketTotals([
        { balance: 60_000, total: 120_000, paidAmount: null },
        { balance: 700_000, total: 700_000, paidAmount: null },
        { balance: 0, total: 110_000, paidAmount: 110_000 },
      ]),
    ).toEqual({ inPockets: 760_000, paid: 110_000, missing: 60_000, count: 3, paidCount: 1 });
  });

  it("un bolsillo en negativo no resta de lo que hay en bolsillos", () => {
    expect(quincenaPocketTotals([{ balance: -5_000, total: 50_000, paidAmount: null }])).toEqual({
      inPockets: 0,
      paid: 0,
      missing: 55_000,
      count: 1,
      paidCount: 0,
    });
  });
});

describe("movimientos dentro del bolsillo", () => {
  const pocketId = "bolsillo";
  const base = { description: null, to_pocket_id: null };

  it("lo de la quincena, lo de antes, lo apartado, lo sacado y el pago", () => {
    expect(
      pocketMovementLabel(
        { ...base, kind: "transfer", origin: "set_aside", to_pocket_id: pocketId },
        pocketId,
      ),
    ).toEqual({ title: "Separado de la quincena", incoming: true });
    expect(
      pocketMovementLabel({ ...base, kind: "income", origin: "opening_balance" }, pocketId),
    ).toEqual({ title: "Ya lo tenías separado", incoming: true });
    expect(
      pocketMovementLabel(
        { ...base, kind: "transfer", origin: "manual", to_pocket_id: pocketId },
        pocketId,
      ),
    ).toEqual({ title: "Separaste de la cuenta", incoming: true });
    expect(
      pocketMovementLabel(
        { ...base, kind: "transfer", origin: "manual", to_pocket_id: "cuenta" },
        pocketId,
      ),
    ).toEqual({ title: "Sacaste a la cuenta", incoming: false });
    expect(
      pocketMovementLabel(
        { ...base, kind: "expense", origin: "manual", description: "Pago Gasolina" },
        pocketId,
      ),
    ).toEqual({ title: "Pago Gasolina", incoming: false });
  });
});

describe("pagos de gastos fijos", () => {
  it("por partes se paga lo de la quincena; todo junto, el valor del mes", () => {
    expect(fixedPayment({ amount: 600_001, per_period: true }, 300_000)).toBe(300_000);
    expect(fixedPayment({ amount: 600_001, per_period: true })).toBe(300_001);
    expect(fixedPayment({ amount: 600_000, per_period: false }, 300_000)).toBe(600_000);
  });

  it("reconoce un gasto que es el pago de un gasto fijo", () => {
    const rent = { id: "a", name: "Arriendo", dueOn: "2026-12-29", amount: 300_000 };
    const plan = { id: "b", name: "Plan de datós", dueOn: "2027-01-10", amount: 15_000 };
    const match = (amount: number, description = "") =>
      matchPendingPayment({ amount, description }, [rent, plan], 20_000)?.id;
    expect(match(300_000)).toBe("a");
    expect(match(200_000, "Abono al ARRIENDO.")).toBe("a");
    expect(match(12_000, "plan de datos enero")).toBe("b");
    // Mismo valor pero pequeño, valor distinto, o el nombre solo como parte de otra palabra.
    expect(match(15_000)).toBeUndefined();
    expect(match(299_000)).toBeUndefined();
    expect(match(40_000, "arriendos")).toBeUndefined();
  });
});
