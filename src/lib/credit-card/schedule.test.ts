import { describe, expect, it } from "vitest";

import { parseIsoDate, type CalendarDate } from "@/lib/dates";

import {
  cardReserve,
  cardSetAside,
  cardStatus,
  firstDueDate,
  installment,
  type CardItem,
  type CardPayment,
} from "./schedule";

const d = (text: string) => parseIsoDate(text) as CalendarDate;
const terms = { statementDay: 25, paymentDay: 11, monthlyRate: 3 };
const item = (overrides: Partial<CardItem>): CardItem => ({
  id: "x",
  name: "Zapatos",
  kind: "purchase",
  principal: 120_000,
  installmentsCount: 1,
  startsOn: d("2026-11-20"),
  isInitial: false,
  heldInFull: false,
  ...overrides,
});
let paymentId = 0;
const pay = (amount: number, paidOn: string): CardPayment => ({
  id: `pago-${++paymentId}`,
  amount,
  paidOn: d(paidOn),
});
const status = (
  items: CardItem[],
  today: string,
  payments: CardPayment[] = [],
  debt = 10_000_000,
) => cardStatus({ terms, items, payments, debt }, d(today));

describe("firstDueDate", () => {
  it("una compra entra al próximo corte y se paga el día de pago siguiente", () => {
    expect(firstDueDate(item({ startsOn: d("2026-11-20") }), terms)).toEqual(d("2026-12-11"));
    expect(firstDueDate(item({ startsOn: d("2026-11-25") }), terms)).toEqual(d("2026-12-11"));
    expect(firstDueDate(item({ startsOn: d("2026-11-26") }), terms)).toEqual(d("2027-01-11"));
  });

  it("lo que venía de antes se paga el próximo día de pago", () => {
    const initial = item({ isInitial: true, startsOn: d("2026-11-05") });
    expect(firstDueDate(initial, terms)).toEqual(d("2026-11-11"));
    expect(firstDueDate({ ...initial, startsOn: d("2026-11-11") }, terms)).toEqual(d("2026-11-11"));
  });

  it("un día 31 cae al final de los meses cortos", () => {
    const end = { statementDay: 15, paymentDay: 31, monthlyRate: 3 };
    expect(firstDueDate(item({ startsOn: d("2027-02-10") }), end)).toEqual(d("2027-02-28"));
  });
});

describe("installment", () => {
  it("una compra a una cuota no paga interés", () => {
    expect(installment(item({}), 1, 3)).toBe(120_000);
  });

  it("abono parejo a capital más el interés sobre lo que se debe", () => {
    const plan = item({ principal: 360_000, installmentsCount: 3 });
    expect([1, 2, 3].map((n) => installment(plan, n, 3))).toEqual([130_800, 127_200, 123_600]);
  });

  it("un avance paga interés aunque sea a una cuota", () => {
    expect(installment(item({ kind: "advance", principal: 100_000 }), 1, 3)).toBe(103_000);
  });

  it("los abonos suman exactamente el capital", () => {
    const plan = item({ principal: 100_000, installmentsCount: 3 });
    const capital = [1, 2, 3].map((n) => installment(plan, n, 0));
    expect(capital.reduce((a, b) => a + b)).toBe(100_000);
  });

  it("la tasa registrada cambia el interés frente a la estimada", () => {
    const plan = item({ principal: 360_000, installmentsCount: 3 });
    expect(installment(plan, 1, 2.5)).toBe(129_000);
  });
});

describe("pagos de la tarjeta", () => {
  const plan = item({ principal: 360_000, installmentsCount: 3, startsOn: d("2026-11-20") });

  it("sin pago, la cuota vencida sigue pendiente y queda atrasada", () => {
    const { items, next } = status([plan], "2026-12-20");
    expect(items[0].paid).toBe(0);
    expect(items[0].late).toBe(130_800);
    // La cuota de enero aún no se factura: lo que toca pagar es la de diciembre, ya atrasada.
    expect(next).toEqual({ dueOn: d("2026-12-11"), amount: 130_800, late: 130_800 });
  });

  it("el pago exacto cubre la cuota del mes y sigue la siguiente", () => {
    const { items, next } = status([plan], "2026-12-12", [pay(130_800, "2026-12-10")]);
    expect(items[0].paid).toBe(1);
    expect(items[0].remaining).toBe(240_000);
    expect(items[0].late).toBe(0);
    expect(next).toEqual({ dueOn: d("2027-01-11"), amount: 127_200, late: 0 });
  });

  it("un plan completo, mes a mes con interés, desaparece al pagar la última cuota", () => {
    const payments = [pay(130_800, "2026-12-11"), pay(127_200, "2027-01-11")];
    expect(status([plan], "2027-01-12", payments).items[0].next?.number).toBe(3);
    const done = status([plan], "2027-02-12", [...payments, pay(123_600, "2027-02-11")]);
    expect(done.items).toEqual([]);
    expect(done.next).toBeNull();
  });

  it("pagar de más es abono: cubre las últimas cuotas y la del mes siguiente no cambia", () => {
    const long = item({ principal: 600_000, installmentsCount: 6, startsOn: d("2026-11-20") });
    const first = installment(long, 1, 3);
    const last = installment(long, 6, 3);
    const { items, next } = status([long], "2026-12-12", [pay(first + last, "2026-12-10")]);
    expect(items[0].paid).toBe(2);
    expect(items[0].next?.number).toBe(2);
    expect(next?.amount).toBe(installment(long, 2, 3));
  });

  it("pagar de menos deja pendiente lo que falta de la cuota", () => {
    const { items, next } = status([plan], "2026-12-12", [pay(100_000, "2026-12-10")]);
    expect(items[0].paid).toBe(0);
    expect(items[0].late).toBe(30_800);
    expect(next?.late).toBe(30_800);
  });

  it("un pago no cubre compras hechas después de él", () => {
    const later = item({ id: "b", principal: 50_000, startsOn: d("2026-12-01") });
    const { items } = status([plan, later], "2026-12-02", [pay(200_000, "2026-11-28")]);
    expect(items.find((entry) => entry.id === "b")?.paid).toBe(0);
  });

  it("suma lo que vence el día más cercano", () => {
    const items = [
      item({ id: "a", principal: 120_000 }),
      item({ id: "b", principal: 50_000, startsOn: d("2026-11-01") }),
      item({ id: "c", principal: 80_000, startsOn: d("2026-11-30") }),
    ];
    expect(status(items, "2026-12-01").next).toEqual({
      dueOn: d("2026-12-11"),
      amount: 170_000,
      late: 0,
    });
  });

  it("si ya no se debe nada, no queda nada pendiente", () => {
    const { items, next, pending } = status([plan], "2026-12-20", [], 0);
    expect([items, pending, next]).toEqual([[], [], null]);
  });

  it("el próximo pago nunca es más que la deuda con los intereses del mes", () => {
    expect(status([plan], "2026-12-01", [], 100_000).next?.amount).toBe(110_800);
  });
});

describe("cardReserve", () => {
  const payDays = [15, 30];
  const old = item({ startsOn: d("2026-11-01"), principal: 180_000 });
  const pendingOf = (items: CardItem[], today: string) => status(items, today).pending;
  const reserve = (
    items: CardItem[],
    split: "first" | "second" | "half",
    period: Parameters<typeof cardReserve>[0]["period"],
    debt = 10_000_000,
  ) => cardReserve({ pending: pendingOf(items, "2026-11-20"), debt, split, payDays, period });
  const first = {
    pay: { year: 2026, month: 11, slot: 1 as const },
    startsOn: d("2026-11-13"),
    nextPayOn: d("2026-11-30"),
  };
  const second = {
    pay: { year: 2026, month: 11, slot: 2 as const },
    startsOn: d("2026-11-30"),
    nextPayOn: d("2026-12-15"),
  };

  it("mitad y mitad: la primera quincena aparta la mitad y la segunda todo", () => {
    expect(reserve([old], "half", first)).toBe(90_000);
    expect(reserve([old], "half", second)).toBe(180_000);
  });

  it("de una sola quincena: la otra no aparta nada", () => {
    expect(reserve([old], "second", first)).toBe(0);
    expect(reserve([old], "first", first)).toBe(180_000);
  });

  it("lo comprado en esta quincena no la toca, salvo que venza antes del próximo pago", () => {
    const fresh = item({ startsOn: d("2026-12-01") });
    expect(reserve([fresh], "first", second)).toBe(0);
    expect(reserve([item({ startsOn: d("2026-12-01"), isInitial: true })], "first", second)).toBe(
      120_000,
    );
    const late = { ...second, nextPayOn: d("2027-01-15") };
    expect(reserve([fresh], "first", late)).toBe(120_000);
  });

  it("el cobro de un gasto fijo se aparta completo desde el día del cobro", () => {
    const charge = item({ startsOn: d("2026-12-01"), principal: 45_000, heldInFull: true });
    expect(reserve([charge], "half", second)).toBe(45_000);
  });

  it("con pago mensual, todo sale del único pago", () => {
    const period = { ...first, startsOn: d("2026-11-30"), nextPayOn: d("2026-12-30") };
    expect(
      cardReserve({
        pending: pendingOf([old], "2026-11-20"),
        debt: 10_000_000,
        split: "half",
        payDays: [30],
        period,
      }),
    ).toBe(180_000);
  });

  it("nunca aparta más de lo que se debe", () => {
    expect(reserve([old], "first", first, 50_000)).toBe(50_000);
  });
});

describe("cardSetAside", () => {
  it("está apartado si la quincena lo aparta y el libre no está en negativo", () => {
    expect(cardSetAside({ card: 180_000, available: 50_000 }, 180_000)).toEqual({
      held: 180_000,
      ready: true,
      missing: 0,
    });
  });

  it("con mitad y mitad falta lo de la otra quincena", () => {
    expect(cardSetAside({ card: 90_000, available: 0 }, 180_000).missing).toBe(90_000);
  });

  it("si el libre está en negativo, eso es lo que falta apartar", () => {
    expect(cardSetAside({ card: 180_000, available: -30_000 }, 180_000)).toEqual({
      held: 150_000,
      ready: false,
      missing: 30_000,
    });
  });
});
