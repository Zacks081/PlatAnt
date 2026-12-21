import {
  allocatePayments,
  dueReserve,
  itemStatus,
  nextOnDay,
  sumLeft,
  type CardPayment,
  type Due,
  type ReserveInput,
} from "@/lib/credit-card/schedule";
import { addMonths, clampDayToMonth, compareDates, type CalendarDate } from "@/lib/dates";
import type { ExpenseSplit } from "@/lib/onboarding/estimate";

/**
 * Calendario de una deuda que no pasa por la tarjeta (un crédito, un préstamo). Como en la
 * tarjeta, todo sale de lo que se debía al registrarla, la cuota, el día de pago y los pagos.
 * Con tasa, cada cuota paga primero los intereses de lo que falta y el resto es capital (cuota
 * fija, como los créditos de los bancos); sin tasa, todo es capital.
 */
export type Debt = {
  id: string;
  name: string;
  /** Lo que se debía al registrarla. */
  principal: number;
  /** La cuota mensual (o todo, si es de pago único). */
  installment: number;
  /** Las cuotas que faltaban al registrarla. */
  installmentsCount: number;
  paymentDay: number;
  /** Fecha del pago, en las de pago único. */
  dueDate: CalendarDate | null;
  /** Interés mensual en porcentaje, si se conoce. */
  monthlyRate: number | null;
  /** El día en que se registró: la primera cuota es el primer día de pago desde ahí. */
  startsOn: CalendarDate;
  split: ExpenseSplit;
  payments: CardPayment[];
  /** Lo que se debe hoy, según su bolsillo (positivo). */
  balance: number;
};

/** Las cuotas de la deuda, sin pagos aplicados. */
export function debtDues(debt: Debt): Due<Debt>[] {
  if (debt.dueDate) {
    const amount = debt.principal;
    return [
      {
        item: debt,
        number: 1,
        dueOn: debt.dueDate,
        amount,
        capital: amount,
        left: amount,
        interestLeft: 0,
      },
    ];
  }
  const first = nextOnDay(debt.startsOn, debt.paymentDay, true);
  const count = Math.max(1, debt.installmentsCount);
  const dues: Due<Debt>[] = [];
  let remaining = debt.principal;
  for (let number = 1; number <= count && remaining > 0; number++) {
    const interest = debt.monthlyRate ? Math.round((remaining * debt.monthlyRate) / 100) : 0;
    // La última cuota cierra lo que falte, aunque no sea igual a las demás.
    const amount =
      number === count
        ? remaining + interest
        : Math.max(interest, Math.min(debt.installment, remaining + interest));
    const capital = amount - interest;
    remaining -= capital;
    const month = addMonths(first, number - 1);
    dues.push({
      item: debt,
      number,
      dueOn: { ...month, day: clampDayToMonth(debt.paymentDay, month) },
      amount,
      capital,
      left: amount,
      interestLeft: interest,
    });
  }
  return dues;
}

/** La cuota que se está cobrando en una fecha: la del próximo día de pago (ese día cuenta). */
function billOn(debt: Debt, date: CalendarDate): CalendarDate {
  return debt.dueDate ?? nextOnDay(date, debt.paymentDay, true);
}

/**
 * Las cuotas con los pagos aplicados y cuánto de cada pago fue interés. Cada pago cubre la cuota
 * de su mes y lo atrasado; lo que sobra es abono a capital (ver `allocatePayments`).
 */
export function debtDuesPaid(debt: Debt) {
  const dues = debtDues(debt);
  const interest = allocatePayments(dues, debt.payments, (paidOn) => billOn(debt, paidOn));
  return { dues, interest };
}

/**
 * Cómo va una deuda en una fecha:
 * - si ya se pagó (saldo en cero) y cuántas cuotas lleva;
 * - lo atrasado y la próxima cuota;
 * - la cuota del mes (la que se está cobrando, con lo atrasado) y si ya se pagó;
 * - cuánto hay que pagar para quedar en cero: el saldo más los intereses de la cuota del mes.
 */
export function debtStatus(debt: Debt, today: CalendarDate) {
  const { dues, interest } = debtDuesPaid(debt);
  const count = dues.length;
  if (debt.balance <= 0) {
    return {
      done: true,
      count,
      paid: count,
      pending: [],
      late: 0,
      next: null,
      bill: null,
      payoff: 0,
      interest,
    };
  }
  const status = itemStatus(debt, dues, today);
  const pending = dues.filter((due) => due.left > 0);
  const billDate = billOn(debt, today);
  const owed = pending.filter((due) => compareDates(due.dueOn, billDate) <= 0);
  const payoff = debt.balance + owed.reduce((total, due) => total + due.interestLeft, 0);
  const amount = Math.min(sumLeft(owed), payoff);
  const billed = dues.some((due) => compareDates(due.dueOn, billDate) === 0);
  return {
    done: false,
    count,
    paid: status.paid,
    pending,
    late: Math.min(status.late, payoff),
    next: status.next && { ...status.next, amount: Math.min(status.next.amount, payoff) },
    bill: {
      dueOn: billDate,
      amount,
      /** Lo que vale la cuota de este mes, se haya pagado o no. */
      total: dues
        .filter((due) => compareDates(due.dueOn, billDate) === 0)
        .reduce((sum, due) => sum + due.amount, 0),
      paid: billed && amount === 0,
    },
    payoff,
    interest,
  };
}

export type DebtStatus = ReturnType<typeof debtStatus>;

/**
 * Cuánto de las deudas tiene que estar apartado en la quincena: cada cuota pendiente se aparta
 * como la de la tarjeta, del pago que le toca según el reparto de la deuda. Nunca más de lo
 * que hace falta para terminar de pagar cada una.
 */
export function debtsReserve(
  debts: readonly Debt[],
  today: CalendarDate,
  payDays: readonly number[],
  period: ReserveInput["period"],
): number {
  return debts.reduce((total, debt) => {
    const status = debtStatus(debt, today);
    const reserve = status.pending.reduce(
      (sum, due) => sum + dueReserve(due, debt.split, payDays, period),
      0,
    );
    return total + Math.min(reserve, status.payoff);
  }, 0);
}
