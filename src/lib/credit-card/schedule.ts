import {
  addMonths,
  clampDayToMonth,
  compareDates,
  type CalendarDate,
  type YearMonth,
} from "@/lib/dates";
import type { ExpenseSplit } from "@/lib/onboarding/estimate";
import { instanceKey, type PayInstance, type PaySlot } from "@/lib/pay-periods/schedule";

/**
 * Calendario de la tarjeta de crédito, sin extractos: todo sale de los días de corte y de
 * pago, y de las compras con sus cuotas. Son estimados; el cuadre de la tarjeta corrige
 * lo que cobre el banco de más.
 */

export type CardTerms = {
  statementDay: number;
  paymentDay: number;
  /** Tasa mensual, en porcentaje. */
  monthlyRate: number;
};

export type CardItem = {
  id: string;
  name: string;
  kind: "purchase" | "advance" | "subscription";
  principal: number;
  installmentsCount: number;
  /** Fecha de la compra o del avance; para lo que venía de antes, cuándo se registró. */
  startsOn: CalendarDate;
  /** Venía de antes de usar la app: su primera cuota es el próximo día de pago. */
  isInitial: boolean;
};

const onDay = (date: YearMonth, day: number): CalendarDate => ({
  year: date.year,
  month: date.month,
  day: clampDayToMonth(day, date),
});

/** El primer «día X del mes» desde una fecha: ese mismo día cuenta si `sameDay`. */
function nextOnDay(date: CalendarDate, day: number, sameDay: boolean): CalendarDate {
  const candidate = onDay(date, day);
  const order = compareDates(candidate, date);
  return order > 0 || (sameDay && order === 0) ? candidate : onDay(addMonths(date, 1), day);
}

/**
 * Cuándo se paga la primera cuota. Una compra entra al corte de ese día o al siguiente, y se
 * paga el primer día de pago después del corte. Lo que venía de antes se paga el próximo día
 * de pago.
 */
export function firstDueDate(item: Pick<CardItem, "startsOn" | "isInitial">, terms: CardTerms) {
  if (item.isInitial) return nextOnDay(item.startsOn, terms.paymentDay, true);
  const statement = nextOnDay(item.startsOn, terms.statementDay, true);
  return nextOnDay(statement, terms.paymentDay, false);
}

/** Fecha de la cuota `number` (la primera es 1). */
export function dueDate(first: CalendarDate, number: number, terms: CardTerms): CalendarDate {
  return onDay(addMonths(first, number - 1), terms.paymentDay);
}

/**
 * La cuota `number` de un plan: abono a capital parejo más el interés del mes sobre lo que se
 * debe, como cobran los bancos. Una compra a una cuota no paga interés; un avance, sí. Un plan
 * mensual cobra siempre su valor.
 */
export function installment(
  item: Pick<CardItem, "kind" | "principal" | "installmentsCount">,
  number: number,
  monthlyRate: number,
): number {
  if (item.kind === "subscription") return item.principal;
  const count = Math.max(1, item.installmentsCount);
  if (number < 1 || number > count) return 0;
  const paidBefore = Math.round((item.principal * (number - 1)) / count);
  const capital = Math.round((item.principal * number) / count) - paidBefore;
  const paysInterest = item.kind === "advance" || count > 1;
  const interest = paysInterest
    ? Math.round(((item.principal - paidBefore) * monthlyRate) / 100)
    : 0;
  return capital + interest;
}

/** Cómo va un plan hoy, contando como pagadas las cuotas cuya fecha ya pasó. */
export function itemStatus(item: CardItem, terms: CardTerms, today: CalendarDate) {
  const first = firstDueDate(item, terms);
  const recurring = item.kind === "subscription";
  const count = recurring ? Infinity : Math.max(1, item.installmentsCount);
  let paid = 0;
  while (paid < count && compareDates(dueDate(first, paid + 1, terms), today) < 0) paid += 1;
  const finished = paid >= count;
  const nextNumber = paid + 1;
  return {
    ...item,
    paid,
    finished,
    /** Lo que falta de capital; en un plan mensual, su valor. */
    remaining: recurring
      ? item.principal
      : item.principal - Math.round((item.principal * paid) / Math.max(1, item.installmentsCount)),
    next: finished
      ? null
      : {
          number: nextNumber,
          dueOn: dueDate(first, nextNumber, terms),
          amount: installment(item, nextNumber, terms.monthlyRate),
        },
  };
}

export type CardItemStatus = ReturnType<typeof itemStatus>;

/** El próximo pago de la tarjeta: la fecha más cercana y la suma de lo que vence ese día. */
export function nextCardPayment(items: readonly CardItemStatus[]) {
  const dues = items.flatMap((item) => (item.next ? [item.next.dueOn] : []));
  if (dues.length === 0) return null;
  const dueOn = dues.reduce((soonest, date) => (compareDates(date, soonest) < 0 ? date : soonest));
  const amount = items
    .filter((item) => item.next && compareDates(item.next.dueOn, dueOn) === 0)
    .reduce((total, item) => total + item.next!.amount, 0);
  return { dueOn, amount };
}

/** Qué parte de un pago de la tarjeta sale de cada pago del mes (primero o segundo). */
function portions(amount: number, split: ExpenseSplit, payDays: readonly number[]) {
  if (payDays.length < 2 || split === "first") return [{ slot: 1 as PaySlot, amount }];
  if (split === "second") return [{ slot: 2 as PaySlot, amount }];
  const half = Math.floor(amount / 2);
  return [
    { slot: 1 as PaySlot, amount: half },
    { slot: 2 as PaySlot, amount: amount - half },
  ];
}

/** El pago del calendario que aparta una parte: el último de ese número antes del vencimiento. */
function coveringPay(dueOn: CalendarDate, slot: PaySlot, payDays: readonly number[]): PayInstance {
  const month = dueOn.day >= payDays[slot - 1] ? dueOn : addMonths(dueOn, -1);
  return { year: month.year, month: month.month, slot };
}

export type ReserveInput = {
  items: readonly CardItemStatus[];
  split: ExpenseSplit;
  payDays: readonly number[];
  /** La quincena de la que se calcula: su pago del calendario, cuándo empezó y el próximo pago. */
  period: { pay: PayInstance; startsOn: CalendarDate; nextPayOn: CalendarDate };
};

/**
 * Cuánto de la tarjeta tiene que estar apartado en esta quincena. Cada cuota se aparta igual
 * que un gasto fijo: del pago que le toca según la tarjeta (primera, segunda o mitad y mitad).
 * Lo que se compró en esta misma quincena no la toca: se aparta desde la siguiente, salvo que
 * se pague antes de ella. Lo que venía de antes sí se aparta, aunque se haya registrado ahora.
 */
export function cardReserve({ items, split, payDays, period }: ReserveInput): number {
  const current = instanceKey(period.pay);
  let total = 0;
  for (const item of items) {
    if (!item.next) continue;
    const { dueOn, amount } = item.next;
    const boughtThisPeriod = !item.isInitial && compareDates(item.startsOn, period.startsOn) >= 0;
    if (compareDates(dueOn, period.nextPayOn) < 0) {
      total += amount;
      continue;
    }
    if (boughtThisPeriod) continue;
    for (const part of portions(amount, split, payDays)) {
      if (instanceKey(coveringPay(dueOn, part.slot, payDays)) <= current) total += part.amount;
    }
  }
  return total;
}

/**
 * Cuánto del próximo pago de la tarjeta está apartado de verdad: lo que la quincena aparta, menos
 * lo que no alcanza si el libre quedó en negativo.
 */
export function cardSetAside(spending: { card: number; available: number }, amount: number) {
  const held = Math.max(0, Math.min(amount, spending.card + Math.min(0, spending.available)));
  return { held, ready: held >= amount, missing: amount - held };
}
