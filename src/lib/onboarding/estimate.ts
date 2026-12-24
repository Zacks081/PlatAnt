import { monthsBetween, type YearMonth } from "@/lib/dates";

/**
 * Cálculos de la configuración inicial. Todo lo de plata lo calcula este código,
 * con pesos enteros; nada de esto lo decide la IA.
 *
 * Son estimados para el resumen del recorrido. El cálculo real de cada quincena
 * (apartados, libre para gastar por día) llega con las issues 6 y 7.
 */

export type PayFrequency = "biweekly" | "monthly";
export type ExpenseSplit = "first" | "second" | "half";

/** Tasa mensual que se usa cuando el usuario no conoce la de su tarjeta. */
export const DEFAULT_MONTHLY_RATE = 3;

/** La tasa que se guarda: la que escribió el usuario, o 3 % marcada como estimada. */
export function resolveCardRate(rate: number | null): {
  monthlyRate: number;
  isEstimated: boolean;
} {
  return rate === null
    ? { monthlyRate: DEFAULT_MONTHLY_RATE, isEstimated: true }
    : { monthlyRate: rate, isEstimated: false };
}

export type CardPlan = {
  kind: "purchase" | "advance" | "subscription";
  principal: number;
  installmentsCount: number;
};

/**
 * Lo que se paga este mes por algo de la tarjeta. Es la próxima cuota, la más alta:
 * - plan mensual: su valor, sin intereses;
 * - compra o avance: el saldo repartido en las cuotas que faltan, más el interés del mes
 *   sobre lo que se debe. Una compra a una sola cuota no paga interés; un avance sí,
 *   desde el primer día.
 * Los bancos cobran el abono a capital fijo y el interés sobre el saldo, así que las
 * siguientes cuotas van bajando: esta es una estimación prudente.
 */
export function planMonthlyPayment(plan: CardPlan, monthlyRate: number): number {
  if (plan.kind === "subscription") return plan.principal;
  const installments = Math.max(1, plan.installmentsCount);
  const capital = Math.ceil(plan.principal / installments);
  const paysInterest = plan.kind === "advance" || installments > 1;
  const interest = paysInterest ? Math.round((plan.principal * monthlyRate) / 100) : 0;
  return capital + interest;
}

/**
 * Cuánto hay que apartar cada mes para llegar a la meta en su fecha.
 * Cuenta los meses que faltan hasta el mes de la meta; si ya es ese mes o pasó, toma uno.
 */
export function goalMonthlyContribution(input: {
  targetAmount: number;
  target: YearMonth;
  today: YearMonth;
}): number {
  const months = Math.max(1, monthsBetween(input.today, input.target));
  return Math.ceil(input.targetAmount / months);
}

/** Pagos que se reciben al mes. */
export const paymentsPerMonth = (frequency: PayFrequency) => (frequency === "biweekly" ? 2 : 1);
