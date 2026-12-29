import { compareDates, type CalendarDate } from "@/lib/dates";
import type { ExpenseSplit } from "@/lib/onboarding/estimate";
import {
  estimatedPayDate,
  instanceKey,
  nearestInstance,
  nextInstance,
  previousInstance,
  type PayInstance,
} from "@/lib/pay-periods/schedule";

/**
 * Una meta de ahorro. Se aporta en los pagos que elige el usuario (cada quincena, o solo la
 * primera o la segunda del mes) hasta su fecha. Con fecha, el aporte sugerido es lo que falta
 * dividido entre los aportes que quedan, así que se recalcula solo si se aporta más, menos o
 * nada. Sin fecha, se aporta un valor fijo.
 */
export type Goal = {
  id: string;
  name: string;
  target: number;
  targetDate: CalendarDate | null;
  /** Aporte fijo por cada aporte, si lo eligió. */
  contribution: number | null;
  split: ExpenseSplit;
  /** El día en que se creó: desde ese pago se cuentan los aportes. */
  createdOn: CalendarDate;
  /** Lo que hay hoy en su bolsillo. */
  saved: number;
  /** Aportes (positivos) y retiros (negativos), por fecha. */
  moves: readonly { on: CalendarDate; amount: number }[];
};

/** La quincena actual: su pago del calendario y cuándo empezó. */
export type GoalPeriod = { pay: PayInstance; startsOn: CalendarDate };

/** El pago del calendario en el que cae una fecha: el último que llegó en o antes de ella. */
function payOn(date: CalendarDate, payDays: readonly number[]): PayInstance {
  let instance = nearestInstance(date, payDays);
  while (compareDates(estimatedPayDate(instance, payDays), date) > 0) {
    instance = previousInstance(instance, payDays);
  }
  return instance;
}

export function goalStatus(
  goal: Goal,
  today: CalendarDate,
  payDays: readonly number[],
  period: GoalPeriod | null,
) {
  const isSlot = (instance: PayInstance) =>
    payDays.length < 2 ||
    goal.split === "half" ||
    (goal.split === "first") === (instance.slot === 1);
  /** Los pagos en que toca aportar, de `from` a `to`, ambos incluidos. */
  const slots = (from: PayInstance, to: PayInstance) => {
    let count = 0;
    for (let i = from; instanceKey(i) <= instanceKey(to); i = nextInstance(i, payDays)) {
      if (isSlot(i)) count++;
    }
    return count;
  };

  const current = period?.pay ?? payOn(today, payDays);
  const end = goal.targetDate ? payOn(goal.targetDate, payDays) : null;
  // Hasta `today`, y no hasta el pago esperado: si el pago se demora, la quincena sigue.
  const moves = period
    ? goal.moves.filter(
        (item) => compareDates(item.on, period.startsOn) >= 0 && compareDates(item.on, today) <= 0,
      )
    : [];
  const now = moves.reduce((total, item) => total + Math.max(0, item.amount), 0);
  const net = moves.reduce((total, item) => total + item.amount, 0);

  const left = Math.max(0, goal.target - goal.saved);
  // Lo que faltaba al empezar la quincena: lo que entró o salió en ella no cambia su aporte.
  const leftAtStart = Math.max(0, goal.target - (goal.saved - net));
  const done = left === 0;
  const passed = !done && goal.targetDate !== null && compareDates(today, goal.targetDate) > 0;
  const slotsLeft = end ? slots(current, end) : 0;
  const total = end ? Math.max(1, slots(payOn(goal.createdOn, payDays), end)) : 0;
  /** El aporte con el que se planeó la meta. */
  const plan = goal.contribution ?? Math.ceil(goal.target / total);
  /** Lo que habría que aportar ahora en cada pago para llegar a la fecha. */
  const needed = end ? Math.ceil(leftAtStart / Math.max(1, slotsLeft)) : plan;
  // Con la fecha ya pasada se sigue al ritmo del plan, sin pedir todo de una vez.
  const perSlot = goal.contribution ?? (passed ? plan : needed);
  /** Lo que esta quincena debe apartar para la meta y aún no se ha aportado. */
  const reserve = !done && isSlot(current) ? Math.max(0, Math.min(perSlot, leftAtStart) - now) : 0;

  const state: "good" | "regular" | "bad" = done
    ? "good"
    : passed
      ? "bad"
      : !end
        ? "good"
        : needed > plan * 2
          ? "bad"
          : needed > plan * 1.1
            ? "regular"
            : "good";

  // Cada punto es un aporte del plan: verdes los hechos, uno ámbar si esta quincena lo aparta.
  const dots = end ? total : Math.max(1, Math.ceil(goal.target / plan));
  const contributed = done ? dots : Math.min(dots, Math.floor(goal.saved / plan));
  const setAside = reserve > 0 && contributed < dots ? 1 : 0;

  return {
    done,
    passed,
    left,
    plan,
    needed,
    perSlot,
    slotsLeft,
    reserve,
    /** Lo aportado en esta quincena. */
    now,
    state,
    /** Si toca aportar en cada pago (quincena) o una vez al mes. */
    everyPay: payDays.length > 1 && goal.split === "half",
    dots: { total: dots, contributed, setAside },
  };
}

export type GoalStatus = ReturnType<typeof goalStatus>;

/** Lo que la quincena aparta para todas las metas. */
export function goalsReserve(
  goals: readonly Goal[],
  today: CalendarDate,
  payDays: readonly number[],
  period: GoalPeriod,
): number {
  return goals.reduce((total, goal) => total + goalStatus(goal, today, payDays, period).reserve, 0);
}

/**
 * Lo que la quincena que termina tenía separado para cada meta y nadie aportó: pasa a la meta con
 * el pago siguiente, para que no vuelva a quedar libre. Si se gastó de más (`available` negativo),
 * esa plata ya no está, así que solo pasa lo que quedó.
 */
export function goalsCarry<G extends Goal>(
  goals: readonly G[],
  today: CalendarDate,
  payDays: readonly number[],
  period: GoalPeriod,
  available: number,
): { goal: G; amount: number }[] {
  let left = goalsReserve(goals, today, payDays, period) + Math.min(0, available);
  return goals.flatMap((goal) => {
    const amount = Math.min(left, goalStatus(goal, today, payDays, period).reserve);
    if (amount <= 0) return [];
    left -= amount;
    return [{ goal, amount }];
  });
}
