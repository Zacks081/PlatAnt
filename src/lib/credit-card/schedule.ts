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
export type CardPayment = { id: string; amount: number; paidOn: CalendarDate };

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
export function nextOnDay(date: CalendarDate, day: number, sameDay: boolean): CalendarDate {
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
export type Due<I = CardItem> = {
  item: I;
  number: number;
  dueOn: CalendarDate;
  amount: number;
  capital: number;
  /** Lo que falta de la cuota, intereses incluidos. */
  left: number;
  /** De lo que falta, cuánto son intereses. */
  interestLeft: number;
};

/**
 * El día de pago de la cuota que ya facturó el banco en una fecha: la del último corte antes de
 * ese día. Lo comprado hasta el corte (por la fecha de la compra) va en esa cuota.
 */
export function billDueOn(date: CalendarDate, terms: CardTerms): CalendarDate {
  const thisMonth = onDay(date, terms.statementDay);
  const statement =
    compareDates(thisMonth, date) < 0 ? thisMonth : onDay(addMonths(date, -1), terms.statementDay);
  return nextOnDay(statement, terms.paymentDay, false);
}

/**
 * Todas las cuotas de la tarjeta, con los pagos aplicados, y cuánto de cada pago fue interés.
 * Cada pago cubre primero la cuota facturada y lo atrasado, de lo más viejo a lo más nuevo, y en
 * cada cuota paga primero los intereses y luego el capital, como los bancos. Lo que sobra es
 * abono a capital: termina las últimas cuotas sin sus intereses, así que las compras terminan
 * antes y la cuota del mes siguiente sigue igual. Un pago solo cubre lo que ya se había comprado.
 */
export function cardDues(
  items: readonly CardItem[],
  terms: CardTerms,
  payments: readonly CardPayment[],
) {
  const dues = items
    .flatMap((item, order) => {
      const first = firstDueDate(item, terms);
      return Array.from({ length: Math.max(1, item.installmentsCount) }, (_, index) => {
        const amount = installment(item, index + 1, terms.monthlyRate);
        const principal = capital(item, index + 1);
        const due: Due = {
          item,
          number: index + 1,
          dueOn: dueDate(first, index + 1, terms),
          amount,
          capital: principal,
          left: amount,
          interestLeft: amount - principal,
        };
        return { order, due };
      });
    })
    .sort(
      (a, b) =>
        compareDates(a.due.dueOn, b.due.dueOn) || a.order - b.order || a.due.number - b.due.number,
    )
    .map(({ due }) => due);

  const interest = allocatePayments(
    dues,
    payments,
    (paidOn) => billDueOn(paidOn, terms),
    (due, paidOn) => compareDates(due.item.startsOn, paidOn) <= 0,
  );
  return { dues, interest };
}

/**
 * Aplica los pagos a las cuotas (las cambia) y dice cuánto de cada pago fue interés.
 * Cada pago cubre primero la cuota que se está cobrando (`billOn` de su fecha) y lo atrasado, de
 * lo más viejo a lo más nuevo, y en cada cuota paga primero los intereses y luego el capital,
 * como los bancos. Lo que sobra es abono a capital: termina las últimas cuotas sin sus intereses,
 * así que se termina de pagar antes y la cuota siguiente sigue igual. Un pago solo cubre las
 * cuotas que `covers` deja (en la tarjeta, lo que ya se había comprado).
 */
export function allocatePayments<I>(
  dues: Due<I>[],
  payments: readonly CardPayment[],
  billOn: (paidOn: CalendarDate) => CalendarDate,
  covers: (due: Due<I>, paidOn: CalendarDate) => boolean = () => true,
): Map<string, number> {
  const interest = new Map<string, number>();
  for (const payment of payments.toSorted((a, b) => compareDates(a.paidOn, b.paidOn))) {
    let money = payment.amount;
    let paidInterest = 0;
    const bill = billOn(payment.paidOn);
    const existing = dues.filter((due) => covers(due, payment.paidOn));
    for (const due of existing) {
      if (money === 0 || compareDates(due.dueOn, bill) > 0) break;
      const take = Math.min(money, due.left);
      const toInterest = Math.min(take, due.interestLeft);
      due.interestLeft -= toInterest;
      due.left -= take;
      money -= take;
      paidInterest += toInterest;
    }
    for (const due of existing.toReversed()) {
      if (money === 0) break;
      const take = Math.min(money, due.left - due.interestLeft);
      due.left -= take;
      money -= take;
      // Con el capital pagado por adelantado, esa cuota ya no cobra intereses.
      if (due.left === due.interestLeft) {
        due.left = 0;
        due.interestLeft = 0;
      }
    }
    interest.set(payment.id, paidInterest);
  }
  return interest;
}

/**
 * Si una compra nueva entra en una cuota que ya se pagó (se anota tarde) y ese pago ya no
 * alcanza: cuándo fue el pago y cuánto faltaría. Si no, null.
 */
export function paidBillShortfall(
  card: Pick<Card, "terms" | "items" | "payments">,
  purchase: Pick<CardItem, "principal" | "installmentsCount" | "startsOn">,
): { paidOn: CalendarDate; short: number } | null {
  const item: CardItem = {
    ...purchase,
    id: "nueva",
    name: "",
    kind: "purchase",
    isInitial: false,
    heldInFull: false,
  };
  const dueOn = firstDueDate(item, card.terms);
  const payment = card.payments.find(
    (candidate) =>
      compareDates(candidate.paidOn, item.startsOn) >= 0 &&
      compareDates(billDueOn(candidate.paidOn, card.terms), dueOn) === 0,
  );
  if (!payment) return null;
  const short = cardDues([...card.items, item], card.terms, card.payments)
    .dues.filter((due) => compareDates(due.dueOn, dueOn) === 0)
    .reduce((total, due) => total + due.left, 0);
  return short > 0 ? { paidOn: payment.paidOn, short } : null;
}

/** Cómo va una compra o un avance: cuotas cubiertas, capital que falta y su próxima cuota. */
export function itemStatus<I extends { principal: number }>(
  item: I,
  dues: readonly Due<I>[],
  today: CalendarDate,
) {
  const own = dues.filter((due) => due.item === item);
  const open = own.filter((due) => due.left > 0);
  const next = open[0];
  return {
    ...item,
    paid: own.length - open.length,
    finished: open.length === 0,
    /** Lo que falta de capital. */
    remaining:
      item.principal -
      own.reduce((total, due) => total + due.capital - (due.left - due.interestLeft), 0),
    /** Lo que se dejó de pagar en cuotas que ya vencieron. */
    late: open
      .filter((due) => compareDates(due.dueOn, today) < 0)
      .reduce((total, due) => total + due.left, 0),
    next: next ? { number: next.number, dueOn: next.dueOn, amount: next.left } : null,
  };
}

export type CardItemStatus = ReturnType<typeof itemStatus<CardItem>>;

export const sumLeft = (dues: readonly Pick<Due<unknown>, "left">[]) =>
  dues.reduce((total, due) => total + due.left, 0);

/**
 * La tarjeta en una fecha:
 * - cómo va cada cosa que se está pagando y las cuotas pendientes;
 * - la cuota del mes (la que ya facturó el banco, con lo atrasado) y si ya se pagó;
 * - el próximo pago: la cuota del mes si falta, o si no, la siguiente;
 * - cuánto hay que pagar para quedar en cero: la deuda más los intereses de la cuota del mes.
 * Si ya no se debe nada, no queda nada pendiente.
 */
export function cardStatus(card: Card, today: CalendarDate) {
  if (card.debt <= 0) {
    return { items: [], pending: [], bill: null, next: null, payoff: 0 };
  }
  const { dues } = cardDues(card.items, card.terms, card.payments);
  const pending = dues.filter((due) => due.left > 0);
  const items = card.items
    .map((item) => itemStatus(item, dues, today))
    .filter((item) => !item.finished);

  const billOn = billDueOn(today, card.terms);
  const billed = dues.filter((due) => compareDates(due.dueOn, billOn) === 0);
  const owed = pending.filter((due) => compareDates(due.dueOn, billOn) <= 0);
  const payoff = card.debt + owed.reduce((total, due) => total + due.interestLeft, 0);
  const amount = Math.min(sumLeft(owed), payoff);
  const bill = {
    dueOn: billOn,
    amount,
    /** Lo que vale la cuota de este mes, se haya pagado o no. */
    total: billed.reduce((sum, due) => sum + due.amount, 0),
    late: Math.min(sumLeft(owed.filter((due) => compareDates(due.dueOn, today) < 0)), payoff),
    /** La cuota de este mes ya está pagada (y había cuota). */
    paid: billed.length > 0 && amount === 0,
  };

  const after = pending.filter((due) => compareDates(due.dueOn, billOn) > 0);
  const upcoming = after.length > 0 ? after[0].dueOn : null;
  const next =
    amount > 0
      ? { dueOn: billOn, amount, late: bill.late }
      : upcoming
        ? {
            dueOn: upcoming,
            amount: Math.min(
              sumLeft(after.filter((due) => compareDates(due.dueOn, upcoming) <= 0)),
              card.debt,
            ),
            late: 0,
          }
        : null;
  return { items, pending, bill, next, payoff };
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
    if (item.heldInFull) {
      total += left;
      continue;
    }
    const boughtThisPeriod = !item.isInitial && compareDates(item.startsOn, period.startsOn) >= 0;
    if (boughtThisPeriod && compareDates(dueOn, period.nextPayOn) >= 0) continue;
    total += dueReserve({ dueOn, left }, split, payDays, period, current);
  }
  return Math.min(total, Math.max(0, debt));
}

/**
 * Cuánto de una cuota tiene que estar apartado en la quincena: completa si vence antes del
 * próximo pago; si no, las partes que ya le tocaba apartar a esta quincena o a las anteriores.
 */
export function dueReserve(
  { dueOn, left }: { dueOn: CalendarDate; left: number },
  split: ExpenseSplit,
  payDays: readonly number[],
  period: ReserveInput["period"],
  current = instanceKey(period.pay),
): number {
  if (compareDates(dueOn, period.nextPayOn) < 0) return left;
  return portions(left, split, payDays)
    .filter((part) => instanceKey(coveringPay(dueOn, part.slot, payDays)) <= current)
    .reduce((total, part) => total + part.amount, 0);
}

/**
 * Cuánto del próximo pago de la tarjeta está apartado de verdad: lo que la quincena aparta, menos
 * lo que no alcanza si el libre quedó en negativo.
 */
export function cardSetAside(spending: { card: number; available: number }, amount: number) {
  const held = Math.max(0, Math.min(amount, spending.card + Math.min(0, spending.available)));
  return { held, ready: held >= amount, missing: amount - held };
}
