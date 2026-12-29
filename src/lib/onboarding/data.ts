import "server-only";

import { redirect } from "next/navigation";

import { getCurrentUser, type CurrentUser } from "@/lib/auth/session";
import { formatIsoDate, parseIsoDate, todayInTimeZone } from "@/lib/dates";
import {
  goalMonthlyContribution,
  paymentsPerMonth,
  planMonthlyPayment,
  resolveCardRate,
} from "@/lib/onboarding/estimate";
import { canOpenStep, currentPath, type StepNumber } from "@/lib/onboarding/steps";
import { getCardData } from "@/lib/credit-card/data";
import { getDebtsData } from "@/lib/debts/data";
import { getGoalsData } from "@/lib/goals/data";
import { firstPeriodParams, payMonthIso } from "@/lib/pay-periods/schedule";
import { spendingFrom } from "@/lib/pay-periods/spending-data";
import { createClient } from "@/lib/supabase/server";

/**
 * Lectura de lo que el usuario registró en la configuración inicial.
 * Todo pasa por el cliente con su sesión, así que la base de datos solo entrega sus filas.
 */

type Supabase = Awaited<ReturnType<typeof createClient>>;

type Result<T> = { data: T; error: { message: string } | null };

/** Si la base de datos falla, que se note: mejor un error que mostrar datos a medias. */
function fail(message: string): never {
  throw new Error(`No se pudieron cargar los datos: ${message}`);
}

/** Resultado de una consulta de varias filas. */
function many<T>(result: Result<T>): NonNullable<T> {
  if (result.error || result.data === null || result.data === undefined) {
    fail(result.error?.message ?? "sin respuesta");
  }
  return result.data as NonNullable<T>;
}

/** Resultado de una consulta de una sola fila, que puede no existir. */
function oneOrNone<T>(result: Result<T>): T {
  if (result.error) fail(result.error.message);
  return result.data;
}

/**
 * Lo primero que hace cada pantalla del recorrido: comprobar la sesión y que la persona
 * pueda abrir ese paso. Quien intenta saltarse pasos vuelve al que le toca.
 */
export async function openStep(step: StepNumber): Promise<{ user: CurrentUser; db: Supabase }> {
  const user = await getCurrentUser();
  if (!canOpenStep(step, user)) redirect(currentPath(user));
  return { user, db: await createClient() };
}

export async function getCategories(db: Supabase, kind: "expense" | "income") {
  const categories = many(
    await db
      .from("categories")
      .select("id, name")
      .eq("kind", kind)
      .is("archived_at", null)
      .order("name"),
  );
  // En orden alfabético, con «Otros» al final.
  const isOther = (name: string) => name === "Otros" || name === "Otros ingresos";
  return [
    ...categories.filter((category) => !isOther(category.name)),
    ...categories.filter((category) => isOther(category.name)),
  ];
}

/** Saldo inicial de cada bolsillo (0 si no tiene). */
export async function getOpeningBalances(db: Supabase) {
  const openings = many(
    await db
      .from("movements")
      .select("amount, pockets!movements_user_id_pocket_id_fkey(kind)")
      .eq("origin", "opening_balance"),
  );
  const balances = { account: 0, cash: 0, credit_card: 0 };
  for (const opening of openings) {
    const kind = opening.pockets?.kind;
    // Los bolsillos de gastos fijos y de deudas tienen su propio saldo inicial.
    if (kind === "account" || kind === "cash" || kind === "credit_card") {
      balances[kind] = opening.amount;
    }
  }
  return balances;
}

/**
 * Lo que ya estaba separado al configurar la app, en el bolsillo de cada gasto fijo y de cada
 * meta. Esa plata está en la cuenta: el total de la cuenta es su saldo inicial más esto.
 */
export async function getSeparated(db: Supabase) {
  const openings = many(
    await db
      .from("movements")
      .select("amount, pockets!movements_user_id_pocket_id_fkey(fixed_expense_id, goal_id)")
      .eq("origin", "opening_balance"),
  );
  const fixed = new Map<string, number>();
  const goals = new Map<string, number>();
  for (const { amount, pockets } of openings) {
    if (pockets?.fixed_expense_id) fixed.set(pockets.fixed_expense_id, amount);
    else if (pockets?.goal_id) goals.set(pockets.goal_id, amount);
  }
  const total = [...fixed.values(), ...goals.values()].reduce((sum, amount) => sum + amount, 0);
  return { fixed, goals, total };
}

/** El bolsillo de un gasto fijo o de una meta. */
export async function pocketOf(db: Supabase, column: "fixed_expense_id" | "goal_id", id: string) {
  const pocket = oneOrNone(await db.from("pockets").select("id").eq(column, id).maybeSingle());
  if (!pocket) fail("no existe el bolsillo");
  return pocket.id;
}

export async function getFixedExpenses(db: Supabase) {
  return many(
    await db
      .from("fixed_expenses")
      .select("id, name, amount, due_day, split, card_from, per_period")
      .eq("active", true)
      .order("due_day")
      .order("name"),
  );
}

/** Las categorías de gasto visibles con su presupuesto, en orden alfabético y «Otros» al final. */
export async function getBudgetCategories(db: Supabase) {
  const categories = many(
    await db
      .from("categories")
      .select("id, name, opening_budget")
      .eq("kind", "expense")
      .is("archived_at", null)
      .order("name"),
  );
  return [
    ...categories.filter((category) => category.name !== "Otros"),
    ...categories.filter((category) => category.name === "Otros"),
  ];
}

/**
 * Cuánto queda para presupuestar en un mes normal: lo que le entra al mes menos sus gastos
 * fijos, la cuota de la tarjeta, las cuotas de sus deudas y lo que aparta para sus metas.
 * No mira la quincena de hoy sino un mes cualquiera. Null si no dijo cuánto le entra.
 */
export async function getBudgetRoom(db: Supabase, user: CurrentUser) {
  if (user.monthlyIncome === null) return null;
  const [expenses, card, debts, goals, separated] = await Promise.all([
    getFixedExpenses(db),
    getCard(db),
    getDebts(db),
    getGoals(db),
    getSeparated(db),
  ]);
  const today = todayInTimeZone(user.timeZone);
  const perMonth = paymentsPerMonth(user.payFrequency);
  const rate = resolveCardRate(card?.monthly_rate ?? null).monthlyRate;

  const fixed = expenses.reduce((sum, expense) => sum + expense.amount, 0);
  const cardPayment = (card?.plans ?? []).reduce(
    (sum, plan) =>
      sum +
      planMonthlyPayment(
        { kind: plan.kind, principal: plan.principal, installmentsCount: plan.installments_count },
        rate,
      ),
    0,
  );
  // Una deuda de pago único no es un gasto de cada mes: no se cuenta.
  const debtPayments = debts
    .filter((debt) => debt.payment_type === "monthly")
    .reduce((sum, debt) => sum + debt.installment_amount, 0);
  const goalsMonthly = goals.reduce((sum, goal) => {
    // El aporte fijo es por cada aporte: dos al mes si va mitad y mitad en quincenas.
    if (goal.contribution !== null)
      return sum + goal.contribution * (perMonth === 2 && goal.split === "half" ? 2 : 1);
    const target = goal.target_date ? parseIsoDate(goal.target_date) : null;
    const left = goal.target_amount - (separated.goals.get(goal.id) ?? 0);
    return target && left > 0
      ? sum + goalMonthlyContribution({ targetAmount: left, target, today })
      : sum;
  }, 0);

  const monthly = user.monthlyIncome - fixed - cardPayment - debtPayments - goalsMonthly;
  return { monthly, perPeriod: Math.floor(monthly / perMonth) };
}

/**
 * Si hay gastos fijos marcados «Se paga con: tarjeta» y todavía no hay tarjeta. En la
 * configuración se pueden marcar antes de registrarla; entonces el paso de la tarjeta no se salta.
 */
export async function needsCard(db: Supabase) {
  const [card, expenses] = await Promise.all([getCard(db), getFixedExpenses(db)]);
  return card === null && expenses.some((expense) => expense.card_from !== null);
}

export async function getCard(db: Supabase) {
  const card = oneOrNone(
    await db
      .from("credit_cards")
      .select(
        "id, statement_day, payment_day, monthly_rate, rate_is_estimated, split, opening_separated",
      )
      .maybeSingle(),
  );
  if (!card) return null;
  const plans = many(
    await db
      .from("installment_plans")
      .select("id, name, kind, principal, installments_count")
      .eq("credit_card_id", card.id)
      // Solo lo que se debía antes de usar la app; las compras nuevas vienen de los gastos.
      .eq("is_initial", true)
      .order("created_at"),
  );
  return { ...card, plans };
}

export async function getDebts(db: Supabase) {
  return many(
    await db
      .from("debts")
      .select(
        "id, name, original_amount, installment_amount, payment_day, installments_remaining, payment_type, due_date, split, monthly_rate, opening_separated",
      )
      .is("closed_at", null)
      .order("created_at"),
  );
}

/** Las metas sin cumplir, de la más antigua a la más nueva. */
export async function getGoals(db: Supabase) {
  return many(
    await db
      .from("goals")
      .select("id, name, target_amount, target_date, contribution, split")
      .is("achieved_at", null)
      .order("created_at"),
  );
}

/** Lo que se debe en la tarjeta: la suma de compras y avances. Los planes mensuales no son deuda. */
export function cardDebt(plans: readonly { kind: string; principal: number }[]): number {
  return plans
    .filter((plan) => plan.kind !== "subscription")
    .reduce((total, plan) => total + plan.principal, 0);
}

/** El último pago que puso en el paso 1, o null si todavía no lo ha puesto. */
export async function getFirstPay(db: Supabase, user: CurrentUser) {
  const profile = oneOrNone(
    await db
      .from("profiles")
      .select("first_pay_on, first_pay_amount")
      .eq("id", user.id)
      .maybeSingle(),
  );
  const on = profile?.first_pay_on ? parseIsoDate(profile.first_pay_on) : null;
  return on && profile?.first_pay_amount ? { on, amount: profile.first_pay_amount } : null;
}

/**
 * Las cifras que tendrá la primera quincena al tocar «Empezar», calculadas igual que en Inicio:
 * la base de datos la abre, lee las cifras y lo deshace todo.
 */
export async function getFirstPeriodPreview(db: Supabase, user: CurrentUser) {
  const firstPay = await getFirstPay(db, user);
  if (!firstPay) return null;
  const { instance, expectedEndOn } = firstPeriodParams(firstPay.on, user.payDays);
  const [inputs, card, debts, goals] = await Promise.all([
    db.rpc("preview_first_period", {
      p_pay_month: payMonthIso(instance),
      p_pay_slot: instance.slot,
      p_expected_end_on: formatIsoDate(expectedEndOn),
      p_today: formatIsoDate(todayInTimeZone(user.timeZone)),
    }),
    getCardData(db, user.timeZone),
    getDebtsData(db, user.timeZone),
    getGoalsData(db, user.timeZone),
  ]);
  if (inputs.error || inputs.data === null) fail(inputs.error?.message ?? "sin vista previa");
  return {
    firstPay,
    card,
    debts: debts.filter((debt) => !debt.closed),
    goals,
    spending: spendingFrom(user, {
      inputs: inputs.data,
      pay: instance,
      isFirst: true,
      card,
      debts,
      goals,
    }),
  };
}
