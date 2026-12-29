import "server-only";

import type { CurrentUser } from "@/lib/auth/session";
import { formatIsoDate, parseIsoDate, todayInTimeZone } from "@/lib/dates";
import type { Db } from "@/lib/movements/data";
import { upcomingPay } from "@/lib/pay-periods/schedule";
import { fixedPayment, quincenaPocketTotals } from "@/lib/pockets/fixed";
import { getFixedPockets } from "@/lib/pockets/fixed-data";
import { nextPayStatus, setAsideTotals } from "@/lib/pay-periods/summary";

/** Lectura de quincenas y apartados, con la sesión del usuario. */

const PERIOD_FIELDS =
  "id, pay_month, pay_slot, started_on, amount_received, expected_end_on, movement_id" as const;

/** Las últimas quincenas, de la más reciente a la más vieja. La primera es la que está en curso. */
export async function getRecentPeriods(db: Db, limit = 1) {
  const { data, error } = await db
    .from("pay_periods")
    .select(PERIOD_FIELDS)
    .order("pay_month", { ascending: false })
    .order("pay_slot", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`No se pudieron cargar las quincenas: ${error.message}`);
  return data;
}

export async function getCurrentPeriod(db: Db) {
  return (await getRecentPeriods(db, 1))[0] ?? null;
}

export type PayPeriodRow = NonNullable<Awaited<ReturnType<typeof getCurrentPeriod>>>;

async function getSetAsides(db: Db, periodId: string, today: string) {
  const { data, error } = await db
    .from("set_asides")
    .select(
      "id, pay_period_id, fixed_expense_id, amount, prior_amount, due_on, paid_movement_id, paid:movements!set_asides_user_id_paid_movement_id_fkey(amount, occurred_on), fixed_expenses(name, amount, per_period)",
    )
    .or(`pay_period_id.eq.${periodId},and(paid_movement_id.is.null,due_on.lt.${today})`)
    .order("due_on")
    .order("created_at");
  if (error) throw new Error(`No se pudieron cargar los apartados: ${error.message}`);
  return data;
}

export type SetAsideRow = Awaited<ReturnType<typeof getSetAsides>>[number];

/**
 * La quincena en curso con sus apartados y cuándo se espera el próximo pago. Antes del primer
 * «Me pagaron» no hay quincena: solo la fecha en que se espera el pago.
 */
export async function getPayOverview(db: Db, user: CurrentUser) {
  const today = todayInTimeZone(user.timeZone);
  const [period, previousPeriod] = await getRecentPeriods(db, 2);
  const [setAsides, pockets] = await Promise.all([
    period ? getSetAsides(db, period.id, formatIsoDate(today)) : [],
    getFixedPockets(db),
  ]);
  const expected = period
    ? parseIsoDate(period.expected_end_on)!
    : upcomingPay(today, user.payDays);

  const items = fixedExpenseItems(setAsides, pockets);
  return {
    today,
    period: period ?? null,
    previousPeriod: previousPeriod ?? null,
    setAsides,
    items,
    pocketTotals: quincenaPocketTotals(items),
    totals: setAsideTotals(setAsides.filter((row) => row.pay_period_id === period?.id)),
    next: { date: expected, ...nextPayStatus(today, expected) },
  };
}

/**
 * Una fila por vencimiento, incluida la deuda vencida. Los fondos de cada bolsillo cubren
 * primero la obligación más antigua.
 */
function fixedExpenseItems(
  setAsides: readonly SetAsideRow[],
  pockets: Awaited<ReturnType<typeof getFixedPockets>>,
) {
  const byDue = new Map<string, SetAsideRow>();
  for (const row of setAsides) {
    if (row.fixed_expense_id) byDue.set(`${row.fixed_expense_id}:${row.due_on}`, row);
  }
  const remainingFunds = new Map([...pockets].map(([id, pocket]) => [id, pocket.balance]));
  const items = [...byDue.values()].map((row) => {
    const fixedExpenseId = row.fixed_expense_id!;
    const pocket = pockets.get(fixedExpenseId);
    const total = row.fixed_expenses ? fixedPayment(row.fixed_expenses, row.amount) : 0;
    const available = remainingFunds.get(fixedExpenseId) ?? 0;
    const balance = row.paid ? 0 : Math.min(total, available);
    remainingFunds.set(fixedExpenseId, available - balance);
    return {
      fixedExpenseId,
      name: row.fixed_expenses?.name ?? pocket?.fixed.name ?? "Gasto fijo",
      // Los gastos fijos no tienen categoría: todos llevan el ícono de bolsillo.
      icon: "bolsillo",
      dueOn: row.due_on,
      total,
      balance,
      hasPocket: pocket !== undefined,
      paidAmount: row.paid?.amount ?? null,
      paidOn: row.paid?.occurred_on ?? null,
    };
  });
  // Por fecha de vencimiento y, el mismo día, por nombre.
  return items.sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.name.localeCompare(b.name, "es"));
}

export type FixedExpenseItem = ReturnType<typeof fixedExpenseItems>[number];

/** Navega los cierres por orden de nómina, incluso si dos pagos llegaron el mismo día. */
export async function getPreviousPeriod(db: Db, periodId: string) {
  const { data: current, error: currentError } = await db
    .from("pay_periods")
    .select("pay_month, pay_slot")
    .eq("id", periodId)
    .maybeSingle();
  if (currentError) throw new Error("No se pudo cargar el período.");
  if (!current) return null;
  const { data, error } = await db
    .from("pay_periods")
    .select("id")
    .or(
      `pay_month.lt.${current.pay_month},and(pay_month.eq.${current.pay_month},pay_slot.lt.${current.pay_slot})`,
    )
    .order("pay_month", { ascending: false })
    .order("pay_slot", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("No se pudo cargar el cierre anterior.");
  return data;
}
