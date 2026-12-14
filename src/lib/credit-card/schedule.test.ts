import { describe, expect, it } from "vitest";

import { parseIsoDate, type CalendarDate } from "@/lib/dates";

import {
  cardReserve,
  cardSetAside,
  firstDueDate,
  installment,
  itemStatus,
  nextCardPayment,
  type CardItem,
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
  ...overrides,
});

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

  it("un plan mensual cobra siempre su valor", () => {
    expect(installment(item({ kind: "subscription", principal: 45_000 }), 9, 3)).toBe(45_000);
  });
});

describe("itemStatus", () => {
  const plan = item({ principal: 300_000, installmentsCount: 3, startsOn: d("2026-10-20") });

  it("cuenta como pagadas las cuotas cuya fecha ya pasó", () => {
    const status = itemStatus(plan, terms, d("2026-12-01"));
    expect(status.paid).toBe(1);
    expect(status.remaining).toBe(200_000);
    expect(status.next).toEqual({ number: 2, dueOn: d("2026-12-11"), amount: 106_000 });
  });

  it("el día de pago la cuota sigue pendiente", () => {
    expect(itemStatus(plan, terms, d("2026-12-11")).next?.number).toBe(2);
  });

  it("termina después de la última cuota", () => {
    const status = itemStatus(plan, terms, d("2027-01-12"));
    expect(status.finished).toBe(true);
    expect(status.remaining).toBe(0);
    expect(status.next).toBeNull();
  });
});

describe("nextCardPayment", () => {
  it("suma lo que vence el día más cercano", () => {
    const today = d("2026-12-01");
    const items = [
      itemStatus(item({ id: "a", principal: 120_000 }), terms, today),
      itemStatus(item({ id: "b", principal: 50_000, startsOn: d("2026-11-01") }), terms, today),
      itemStatus(item({ id: "c", principal: 80_000, startsOn: d("2026-11-30") }), terms, today),
    ];
    expect(nextCardPayment(items)).toEqual({ dueOn: d("2026-12-11"), amount: 170_000 });
    expect(nextCardPayment([])).toBeNull();
  });
});

describe("cardReserve", () => {
  const payDays = [15, 30];
  const old = itemStatus(
    item({ startsOn: d("2026-11-01"), principal: 180_000 }),
    terms,
    d("2026-11-20"),
  );

  it("mitad y mitad: la primera quincena aparta la mitad y la segunda todo", () => {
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
    expect(cardReserve({ items: [old], split: "half", payDays, period: first })).toBe(90_000);
    expect(cardReserve({ items: [old], split: "half", payDays, period: second })).toBe(180_000);
  });

  it("de una sola quincena: la otra no aparta nada", () => {
    const first = {
      pay: { year: 2026, month: 11, slot: 1 as const },
      startsOn: d("2026-11-13"),
      nextPayOn: d("2026-11-30"),
    };
    expect(cardReserve({ items: [old], split: "second", payDays, period: first })).toBe(0);
    expect(cardReserve({ items: [old], split: "first", payDays, period: first })).toBe(180_000);
  });

  it("lo comprado en esta quincena no la toca, salvo que venza antes del próximo pago", () => {
    const period = {
      pay: { year: 2026, month: 11, slot: 2 as const },
      startsOn: d("2026-11-30"),
      nextPayOn: d("2026-12-15"),
    };
    const fresh = itemStatus(item({ startsOn: d("2026-12-01") }), terms, d("2026-12-02"));
    expect(fresh.next?.dueOn).toEqual(d("2027-01-11"));
    expect(cardReserve({ items: [fresh], split: "first", payDays, period })).toBe(0);

    const opening = itemStatus(
      item({ startsOn: d("2026-12-01"), isInitial: true }),
      terms,
      d("2026-12-02"),
    );
    expect(cardReserve({ items: [opening], split: "first", payDays, period })).toBe(120_000);

    const dueSoon = { ...fresh, next: { number: 1, dueOn: d("2026-12-11"), amount: 120_000 } };
    expect(cardReserve({ items: [dueSoon], split: "first", payDays, period })).toBe(120_000);
  });

  it("con pago mensual, todo sale del único pago", () => {
    const period = {
      pay: { year: 2026, month: 11, slot: 1 as const },
      startsOn: d("2026-11-30"),
      nextPayOn: d("2026-12-30"),
    };
    expect(cardReserve({ items: [old], split: "half", payDays: [30], period })).toBe(180_000);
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
