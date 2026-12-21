import { describe, expect, it } from "vitest";

import { parseIsoDate, type CalendarDate } from "@/lib/dates";

import { debtDues, debtDuesPaid, debtStatus, debtsReserve, type Debt } from "./schedule";

const d = (text: string) => parseIsoDate(text) as CalendarDate;
let paymentId = 0;
const pay = (amount: number, paidOn: string) => ({
  id: `pago-${++paymentId}`,
  amount,
  paidOn: d(paidOn),
});
// Préstamo de Laura: 600.000 en 6 cuotas de 100.000 los 30, sin intereses.
const debt = (overrides: Partial<Debt> = {}): Debt => ({
  id: "laura",
  name: "Préstamo de Laura",
  principal: 600_000,
  installment: 100_000,
  installmentsCount: 6,
  paymentDay: 30,
  dueDate: null,
  monthlyRate: null,
  startsOn: d("2026-11-10"),
  split: "half",
  payments: [],
  balance: 600_000,
  ...overrides,
});

describe("debtDues", () => {
  it("sin tasa: cuotas iguales desde el primer día de pago", () => {
    const dues = debtDues(debt());
    expect(dues.map((due) => due.amount)).toEqual(Array(6).fill(100_000));
    expect(dues[0].dueOn).toEqual(d("2026-11-30"));
    // En febrero el 30 no existe: se paga el último día.
    expect(dues[3].dueOn).toEqual(d("2027-02-28"));
  });

  it("con tasa: cada cuota paga primero los intereses de lo que falta y la última cierra", () => {
    const dues = debtDues(debt({ principal: 1_000_000, installment: 200_000, monthlyRate: 2 }));
    expect(dues[0]).toMatchObject({ amount: 200_000, interestLeft: 20_000, capital: 180_000 });
    expect(dues[1]).toMatchObject({ amount: 200_000, interestLeft: 16_400, capital: 183_600 });
    expect(dues.reduce((total, due) => total + due.capital, 0)).toBe(1_000_000);
  });

  it("de pago único: una sola cuota en su fecha", () => {
    const dues = debtDues(debt({ dueDate: d("2027-03-15"), installmentsCount: 1 }));
    expect(dues).toHaveLength(1);
    expect(dues[0]).toMatchObject({ dueOn: d("2027-03-15"), amount: 600_000 });
  });
});

describe("pagos de una deuda", () => {
  it("pago igual a la cuota: queda pagada y la próxima es la del mes siguiente", () => {
    const status = debtStatus(
      debt({ payments: [pay(100_000, "2026-11-28")], balance: 500_000 }),
      d("2026-12-01"),
    );
    expect(status.paid).toBe(1);
    expect(status.late).toBe(0);
    expect(status.next).toEqual({ number: 2, dueOn: d("2026-12-30"), amount: 100_000 });
  });

  it("pago mayor: lo de más es abono y la cuota siguiente sigue igual", () => {
    const status = debtStatus(
      debt({ payments: [pay(250_000, "2026-11-28")], balance: 350_000 }),
      d("2026-12-01"),
    );
    // Cubrió la cuota 1, la 6 completa y la mitad de la 5.
    expect(status.paid).toBe(2);
    expect(status.next).toEqual({ number: 2, dueOn: d("2026-12-30"), amount: 100_000 });
    expect(status.pending.at(-1)).toMatchObject({ number: 5, left: 50_000 });
  });

  it("pago menor: lo que falta queda atrasado cuando pasa el día de pago", () => {
    const status = debtStatus(
      debt({ payments: [pay(60_000, "2026-11-28")], balance: 540_000 }),
      d("2026-12-05"),
    );
    expect(status.late).toBe(40_000);
    expect(status.next).toEqual({ number: 1, dueOn: d("2026-11-30"), amount: 40_000 });
  });

  it("la cuota del mes se paga una vez: ya pagada, lo siguiente es abono", () => {
    const paid = debt({ payments: [pay(100_000, "2026-12-20")], balance: 500_000 });
    // La primera cuota (30 nov) no se pagó a tiempo: el pago del 20 dic la cubre a ella.
    expect(debtStatus(paid, d("2026-12-21")).bill).toEqual({
      dueOn: d("2026-12-30"),
      amount: 100_000,
      total: 100_000,
      paid: false,
    });
    const both = debt({
      payments: [pay(100_000, "2026-11-28"), pay(100_000, "2026-12-20")],
      balance: 400_000,
    });
    expect(debtStatus(both, d("2026-12-21")).bill).toEqual({
      dueOn: d("2026-12-30"),
      amount: 0,
      total: 100_000,
      paid: true,
    });
  });

  it("último pago: con el saldo en cero la deuda queda pagada y sin pendientes", () => {
    const status = debtStatus(
      debt({ payments: [pay(600_000, "2026-11-28")], balance: 0 }),
      d("2026-12-01"),
    );
    expect(status).toMatchObject({ done: true, pending: [], next: null, late: 0, payoff: 0 });
  });

  it("con tasa: de cada pago separa los intereses; el abono no paga intereses", () => {
    const loan = debt({ principal: 1_000_000, installment: 200_000, monthlyRate: 2 });
    const first = pay(200_000, "2026-11-28");
    const extra = pay(300_000, "2026-12-29");
    const { interest } = debtDuesPaid({ ...loan, payments: [first, extra] });
    expect(interest.get(first.id)).toBe(20_000);
    // El 29 dic cubre la cuota 2 (16.400 de interés) y el resto es abono a capital.
    expect(interest.get(extra.id)).toBe(16_400);
  });

  it("para quedar en cero: el saldo más los intereses de la cuota del mes", () => {
    const loan = debt({ principal: 1_000_000, installment: 200_000, monthlyRate: 2 });
    expect(debtStatus({ ...loan, balance: 1_000_000 }, d("2026-11-20")).payoff).toBe(1_020_000);
  });
});

describe("debtsReserve", () => {
  const period = {
    pay: { year: 2026, month: 12, slot: 1 as const },
    startsOn: d("2026-12-15"),
    nextPayOn: d("2026-12-30"),
  };

  it("mitad y mitad: la quincena del 15 aparta la mitad de la cuota del 30", () => {
    expect(debtsReserve([debt()], d("2026-12-16"), [15, 30], period)).toBe(
      // La del 30 nov (atrasada) completa y la mitad de la del 30 dic.
      150_000,
    );
  });

  it("una deuda pagada ya no aparta nada", () => {
    const done = debt({ payments: [pay(600_000, "2026-11-28")], balance: 0 });
    expect(debtsReserve([done], d("2026-12-16"), [15, 30], period)).toBe(0);
  });
});
