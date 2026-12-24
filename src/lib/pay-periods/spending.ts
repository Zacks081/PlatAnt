import { z } from "zod";

import { compareDates, daysBetween, parseIsoDate, type CalendarDate } from "@/lib/dates";

const integer = z.number().int();
const date = z.iso.date();
export const spendingInputsSchema = z.object({
  startsOn: date,
  expectedEndOn: date,
  nextStart: date.nullable(),
  asOf: date,
  received: integer,
  liquid: integer,
  protected: integer,
  missing: integer,
  fixedPaid: integer,
  reconciled: integer,
  categories: z.array(
    z.object({
      category_id: z.uuid().nullable(),
      name: z.string(),
      icon: z.string().nullable(),
      planned: integer.nullable(),
      spent: integer,
    }),
  ),
});

export type SpendingInputs = z.infer<typeof spendingInputsSchema>;

/**
 * Presupuesto recomendado para gastos variables y caja disponible hasta el próximo pago.
 * `card`, `debts` y `goals` son lo que la quincena tiene que apartar para la tarjeta, las deudas
 * y las metas.
 */
export function periodSpending(input: SpendingInputs, card = 0, debts = 0, goals = 0) {
  const categories = input.categories.map((category) => ({
    ...category,
    remainder: category.planned === null ? null : category.planned - category.spent,
  }));
  const spent = categories.reduce((total, row) => total + row.spent, 0);
  const planned = categories.reduce((total, row) => total + (row.planned ?? 0), 0);
  const allocated = categories.reduce((total, row) => total + Math.max(0, row.remainder ?? 0), 0);
  const committed = input.protected + input.missing + card + debts + goals;
  const available = input.liquid - committed;
  const unassigned = Math.max(0, available - allocated);
  const days = (from: string, to: string) => daysBetween(parseIsoDate(from)!, parseIsoDate(to)!);
  const remainingDays = days(input.asOf, input.expectedEndOn);
  const overdue = !input.nextStart && remainingDays < 0;
  const daily =
    input.nextStart || overdue
      ? null
      : Math.floor(Math.max(0, available) / Math.max(1, remainingDays));
  const periodDays = Math.max(1, days(input.startsOn, input.nextStart ?? input.expectedEndOn));
  const elapsedDays = Math.min(periodDays, Math.max(0, days(input.startsOn, input.asOf) + 1));
  const pace = (Math.max(0, available + spent) * elapsedDays) / periodDays;
  const overPace = spent > pace * 1.1;
  const status = available < 0 ? "bad" : overPace || available === 0 ? "regular" : "good";

  return {
    ...input,
    categories,
    spent,
    planned,
    card,
    debts,
    goals,
    committed,
    available,
    unassigned,
    remainingDays: Math.max(1, remainingDays),
    /** En qué día de la quincena va, para «día 7 de 14». */
    day: elapsedDays,
    periodDays,
    overdue,
    daily,
    status,
  } as const;
}

export type PeriodSpending = ReturnType<typeof periodSpending>;

export function periodClosingPath(periodId: string) {
  return `/quincena/cierre/${periodId}`;
}

/**
 * En la primera quincena, lo separado para la tarjeta o una deuda es lo que la persona dijo
 * tener al configurar la app, menos lo que ya pagó en esa quincena.
 */
export function firstPeriodReserve(
  separated: number,
  payments: readonly { amount: number; paidOn: CalendarDate }[],
  startsOn: CalendarDate,
): number {
  const paid = payments
    .filter((payment) => compareDates(payment.paidOn, startsOn) >= 0)
    .reduce((total, payment) => total + payment.amount, 0);
  return Math.max(0, separated - paid);
}
