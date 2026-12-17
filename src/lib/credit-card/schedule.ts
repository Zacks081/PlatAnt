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
 * pago, de las compras con sus cuotas y de los pagos que se registran. Son estimados; el cuadre
 * de la tarjeta corrige lo que cobre el banco de más.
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
  kind: "purchase" | "advance";
  principal: number;
  installmentsCount: number;
  /** Fecha de la compra o del avance; para lo que venía de antes, cuándo se registró. */
  startsOn: CalendarDate;
  /** Venía de antes de usar la app: su primera cuota es el próximo día de pago. */
  isInitial: boolean;
  /**
   * El cobro de un gasto fijo que se paga con la tarjeta: su plata ya estaba apartada en el
   * bolsillo, así que la tarjeta la aparta completa desde el cobro.
   */
  heldInFull: boolean;
};

/** Un pago a la tarjeta: un traslado de la cuenta o el efectivo a la tarjeta. */
export type CardPayment = { amount: number; paidOn: CalendarDate };

export type Card = {
  terms: CardTerms;
  items: readonly CardItem[];
  payments: readonly CardPayment[];
  /** Lo que se debe hoy según los movimientos (positivo). */
  debt: number;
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

type PlanShape = Pick<CardItem, "kind" | "principal" | "installmentsCount">;

/** El abono a capital de la cuota `number`: el capital repartido parejo entre las cuotas. */
function capital(item: PlanShape, number: number): number {
  const count = Math.max(1, item.installmentsCount);
  if (number < 1 || number > count) return 0;
  return (
    Math.round((item.principal * number) / count) -
    Math.round((item.principal * (number - 1)) / count)
  );
}

/**
 * La cuota `number` de un plan: abono a capital parejo más el interés del mes sobre lo que se
 * debe, como cobran los bancos. Una compra a una cuota no paga interés; un avance, sí.
 */
export function installment(item: PlanShape, number: number, monthlyRate: number): number {
  const count = Math.max(1, item.installmentsCount);
  if (number < 1 || number > count) return 0;
  const owed = item.principal - Math.round((item.principal * (number - 1)) / count);
  const paysInterest = item.kind === "advance" || count > 1;
  const interest = paysInterest ? Math.round((owed * monthlyRate) / 100) : 0;
  return capital(item, number) + interest;
}

/** Una cuota del calendario, con lo que le falta por pagar después de los pagos. */
export type Due = {
  item: CardItem;
  number: number;
  dueOn: CalendarDate;
  amount: number;
  capital: number;
  left: number;
};

/**
 * Todas las cuotas de la tarjeta, con los pagos aplicados. Cada pago cubre primero lo que ya
 * venció y lo del día de pago que viene, de lo más viejo a lo más nuevo. Lo que sobra es abono:
 * cubre las últimas cuotas, así que las compras terminan antes y la cuota del mes sigue igual.
 * Un pago solo cubre lo que ya se había comprado cuando se hizo.
 */
export function cardDues(
  items: readonly CardItem[],
  terms: CardTerms,
  payments: readonly CardPayment[],
): Due[] {
  const dues = items
    .flatMap((item, order) => {
      const first = firstDueDate(item, terms);
      return Array.from({ length: Math.max(1, item.installmentsCount) }, (_, index) => {
        const amount = installment(item, index + 1, terms.monthlyRate);
        const due: Due = {
          item,
          number: index + 1,
          dueOn: dueDate(first, index + 1, terms),
          amount,
          capital: capital(item, index + 1),
          left: amount,
        };
        return { order, due };
      });
    })
    .sort(
      (a, b) =>
        compareDates(a.due.dueOn, b.due.dueOn) || a.order - b.order || a.due.number - b.due.number,
    )
    .map(({ due }) => due);

  for (const payment of payments.toSorted((a, b) => compareDates(a.paidOn, b.paidOn))) {
    let money = payment.amount;
    const take = (due: Due) => {
      const amount = Math.min(money, due.left);
      due.left -= amount;
      money -= amount;
    };
    const bill = nextOnDay(payment.paidOn, terms.paymentDay, true);
    const existing = dues.filter((due) => compareDates(due.item.startsOn, payment.paidOn) <= 0);
    for (const due of existing) {
      if (money === 0 || compareDates(due.dueOn, bill) > 0) break;
      take(due);
    }
    for (const due of existing.toReversed()) {
      if (money === 0) break;
      take(due);
    }
  }
  return dues;
}

/** Cómo va una compra o un avance: cuotas cubiertas, capital que falta y su próxima cuota. */
export function itemStatus(item: CardItem, dues: readonly Due[], today: CalendarDate) {
  const own = dues.filter((due) => due.item === item);
  const open = own.filter((due) => due.left > 0);
  const covered = own.filter((due) => due.left === 0);
  const next = open[0];
  return {
    ...item,
    paid: covered.length,
    finished: open.length === 0,
    /** Lo que falta de capital. */
    remaining: item.principal - covered.reduce((total, due) => total + due.capital, 0),
    /** Lo que se dejó de pagar en cuotas que ya vencieron. */
    late: open
      .filter((due) => compareDates(due.dueOn, today) < 0)
      .reduce((total, due) => total + due.left, 0),
    next: next ? { number: next.number, dueOn: next.dueOn, amount: next.left } : null,
  };
}

export type CardItemStatus = ReturnType<typeof itemStatus>;

/**
 * El próximo pago de la tarjeta: el día de pago más cercano y lo que hay que pagar ese día,
 * con lo atrasado. Nunca más de lo que se debe.
 */
export function nextCardPayment(pending: readonly Due[], today: CalendarDate, debt: number) {
  if (pending.length === 0 || debt <= 0) return null;
  const upcoming = pending.filter((due) => compareDates(due.dueOn, today) >= 0);
  const dueOn = (upcoming.length > 0 ? upcoming : pending).reduce((soonest, due) =>
    compareDates(due.dueOn, soonest.dueOn) < 0 ? due : soonest,
  ).dueOn;
  const sum = (dues: readonly Due[]) => dues.reduce((total, due) => total + due.left, 0);
  const late = sum(pending.filter((due) => compareDates(due.dueOn, today) < 0));
  const amount = sum(pending.filter((due) => compareDates(due.dueOn, dueOn) <= 0));
  return { dueOn, amount: Math.min(amount, debt), late: Math.min(late, debt) };
}

/**
 * La tarjeta en una fecha: cómo va cada cosa que se está pagando, las cuotas pendientes y el
 * próximo pago. Si ya no se debe nada, no queda nada pendiente.
 */
export function cardStatus(card: Card, today: CalendarDate) {
  if (card.debt <= 0) return { items: [], pending: [], next: null };
  const dues = cardDues(card.items, card.terms, card.payments);
  const pending = dues.filter((due) => due.left > 0);
  const items = card.items
    .map((item) => itemStatus(item, dues, today))
    .filter((item) => !item.finished);
  return { items, pending, next: nextCardPayment(pending, today, card.debt) };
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
  /** Las cuotas que faltan por pagar (`cardStatus(...).pending`). */
  pending: readonly Due[];
  debt: number;
  split: ExpenseSplit;
  payDays: readonly number[];
  /** La quincena de la que se calcula: su pago del calendario, cuándo empezó y el próximo pago. */
  period: { pay: PayInstance; startsOn: CalendarDate; nextPayOn: CalendarDate };
};

/**
 * Cuánto de la tarjeta tiene que estar apartado en esta quincena. Cada cuota se aparta igual
 * que un gasto fijo: del pago que le toca según la tarjeta (primera, segunda o mitad y mitad).
 * Lo atrasado y lo que vence antes del próximo pago se aparta completo, igual que los cobros
 * de los gastos fijos. Lo que se compró en esta misma quincena no la toca: se aparta desde la
 * siguiente. Lo que venía de antes sí se aparta, aunque se haya registrado ahora.
 */
export function cardReserve({ pending, debt, split, payDays, period }: ReserveInput): number {
  const current = instanceKey(period.pay);
  let total = 0;
  for (const { item, dueOn, left } of pending) {
    if (compareDates(dueOn, period.nextPayOn) < 0 || item.heldInFull) {
      total += left;
      continue;
    }
    const boughtThisPeriod = !item.isInitial && compareDates(item.startsOn, period.startsOn) >= 0;
    if (boughtThisPeriod) continue;
    for (const part of portions(left, split, payDays)) {
      if (instanceKey(coveringPay(dueOn, part.slot, payDays)) <= current) total += part.amount;
    }
  }
  return Math.min(total, Math.max(0, debt));
}

/**
 * Cuánto del próximo pago de la tarjeta está apartado de verdad: lo que la quincena aparta, menos
 * lo que no alcanza si el libre quedó en negativo.
 */
export function cardSetAside(spending: { card: number; available: number }, amount: number) {
  const held = Math.max(0, Math.min(amount, spending.card + Math.min(0, spending.available)));
  return { held, ready: held >= amount, missing: amount - held };
}
