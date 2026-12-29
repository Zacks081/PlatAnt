"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import type { CurrentUser } from "@/lib/auth/session";
import { compareDates, formatIsoDate, parseIsoDate, todayInTimeZone } from "@/lib/dates";
import { firstFieldErrors, readForm, type FormState } from "@/lib/forms";
import { cardDebt, getCard, needsCard, openStep, pocketOf } from "@/lib/onboarding/data";
import { resolveCardRate } from "@/lib/onboarding/estimate";
import { firstPeriodParams, payMonthIso } from "@/lib/pay-periods/schedule";
import { formatLongDate, NEW_CATEGORY } from "@/lib/onboarding/labels";
import {
  LAST_STEP,
  pathAfterStep,
  SETTINGS_PATH,
  stepPath,
  STEPS,
  SUMMARY_PATH,
  type StepNumber,
} from "@/lib/onboarding/steps";
import {
  balancesSchema,
  budgetSchema,
  cardSchema,
  debtSchema,
  firstPaySchema,
  fixedExpenseSchema,
  goalSchema,
  incomeSchema,
  planSchema,
  separatedSchema,
} from "@/lib/onboarding/validation";
import { GOALS_PATH } from "@/lib/goals/paths";
import { DEBTS_PATH } from "@/lib/credit-card/paths";

/**
 * Acciones de la configuración inicial. Cada una comprueba la sesión, valida lo que llega
 * y escribe con los permisos del propio usuario: la base de datos no le deja tocar
 * nada que no sea suyo.
 */

type Db = Awaited<ReturnType<typeof openStep>>["db"];

const SAVE_ERROR: FormState = { message: "No pudimos guardar. Intenta de nuevo en un momento." };
const NEW_PLAN_PATH = `${stepPath(4)}/cuotas/nueva`;
const idSchema = z.uuid();

/**
 * Después de guardar, el navegador debe olvidar las copias que tenía de las pantallas:
 * si no, al devolverse mostraría los datos de antes de guardar.
 */
function finish(path: string): never {
  revalidatePath("/", "layout");
  redirect(path);
}

/**
 * Lo separado de antes solo se pregunta en la configuración inicial: después, la plata de los
 * bolsillos se mueve desde Bolsillos. Devuelve el valor, o null si no aplica.
 */
function readSeparated(user: CurrentUser, text: string) {
  if (user.onboardingCompleted) return { value: null };
  const parsed = separatedSchema.safeParse(text);
  return { value: parsed.success ? parsed.data : undefined };
}

const SEPARATED_INVALID = "Escribe un valor válido.";

/** Deja anotado que el paso quedó hecho, sin devolver nunca el avance. */
async function markStepDone(db: Db, user: CurrentUser, step: StepNumber) {
  if (user.onboardingCompleted || user.onboardingStep >= step) return;
  const { error } = await db.from("profiles").update({ onboarding_step: step }).eq("id", user.id);
  if (error) throw new Error(`No se pudo guardar el avance: ${error.message}`);
}

// --- Paso 1: ingresos -------------------------------------------------------

export async function saveIncome(_previous: FormState, formData: FormData): Promise<FormState> {
  const { user, db } = await openStep(1);
  const values = readForm(formData, [
    "monthlyIncome",
    "payFrequency",
    "payDay1",
    "payDay2",
    "firstPayOn",
    "firstPayAmount",
  ]);

  const parsed = incomeSchema.safeParse(values);
  // El último pago solo se pregunta en la configuración inicial.
  const firstPay = user.onboardingCompleted ? null : firstPaySchema.safeParse(values);
  const errors = {
    ...(parsed.success ? {} : firstFieldErrors(parsed.error)),
    ...(firstPay && !firstPay.success ? firstFieldErrors(firstPay.error) : {}),
  };
  if (!parsed.success || (firstPay && !firstPay.success)) return { errors, values };

  if (firstPay) {
    const today = todayInTimeZone(user.timeZone);
    if (compareDates(firstPay.data.firstPayOn, today) > 0) {
      return { errors: { firstPayOn: "La fecha no puede ser después de hoy." }, values };
    }
    const { expectedEndOn } = firstPeriodParams(firstPay.data.firstPayOn, parsed.data.payDays);
    if (compareDates(expectedEndOn, today) < 0) {
      return {
        errors: {
          firstPayOn: `Después de ese pago, el siguiente era el ${formatLongDate(expectedEndOn)}. Pon el último que te llegó.`,
        },
        values,
      };
    }
  }

  const { error } = await db
    .from("profiles")
    .update({
      monthly_income: parsed.data.monthlyIncome,
      pay_frequency: parsed.data.payFrequency,
      pay_days: parsed.data.payDays,
      onboarding_step: Math.max(user.onboardingStep, 1),
      ...(firstPay?.success && {
        first_pay_on: formatIsoDate(firstPay.data.firstPayOn),
        first_pay_amount: firstPay.data.firstPayAmount,
      }),
    })
    .eq("id", user.id);
  if (error) return { ...SAVE_ERROR, values };
  // Con un solo pago al mes ya no hay partes de quincena.
  if (parsed.data.payFrequency === "monthly") {
    const { error: partsError } = await db
      .from("fixed_expenses")
      .update({ per_period: false })
      .eq("per_period", true);
    if (partsError) return { ...SAVE_ERROR, values };
  }

  finish(pathAfterStep(1, user));
}

// --- Paso 2: saldos de hoy --------------------------------------------------

export async function saveBalances(_previous: FormState, formData: FormData): Promise<FormState> {
  const { user, db } = await openStep(2);
  // Después de la configuración, la plata se corrige con el cuadre de saldo.
  if (user.onboardingCompleted) redirect(SETTINGS_PATH);
  const values = readForm(formData, ["account", "cash"]);

  const parsed = balancesSchema.safeParse(values);
  if (!parsed.success) return { errors: firstFieldErrors(parsed.error), values };

  // Solo lo disponible: lo separado se suma aparte, en cada gasto fijo y meta.
  const amounts = { account: parsed.data.account, cash: parsed.data.cash };
  for (const kind of ["account", "cash"] as const) {
    const { error } = await db.rpc("set_opening_balance", {
      p_kind: kind,
      p_amount: amounts[kind],
    });
    if (error) return { ...SAVE_ERROR, values };
  }

  await markStepDone(db, user, 2);
  finish(pathAfterStep(2, user));
}

// --- Paso 3: gastos fijos ---------------------------------------------------

export async function saveFixedExpense(
  id: string | null,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { user, db } = await openStep(3);
  const values = readForm(formData, [
    "amount",
    "name",
    "dueDay",
    "split",
    "paidWith",
    "parts",
    "separated",
  ]);

  const parsed = fixedExpenseSchema.safeParse(values);
  const separated = readSeparated(user, values.separated);
  if (!parsed.success || separated.value === undefined) {
    return {
      errors: {
        ...(parsed.success ? {} : firstFieldErrors(parsed.error)),
        ...(separated.value === undefined && { separated: SEPARATED_INVALID }),
      },
      values,
    };
  }
  const fixedId = id ? idSchema.parse(id) : null;

  // Con tarjeta, el cobro automático empieza el día en que se pasó a la tarjeta.
  let cardFrom: string | null = null;
  if (parsed.data.paidWith === "credit_card") {
    const { data: current } = id
      ? await db
          .from("fixed_expenses")
          .select("card_from")
          .eq("id", idSchema.parse(id))
          .maybeSingle()
      : { data: null };
    cardFrom = current?.card_from ?? formatIsoDate(todayInTimeZone(user.timeZone));
  }
  const row = {
    name: parsed.data.name,
    amount: parsed.data.amount,
    due_day: parsed.data.dueDay,
    split: parsed.data.split,
    card_from: cardFrom,
    per_period: parsed.data.parts === "two" && parsed.data.split === "half" && cardFrom === null,
  };
  const saved = fixedId
    ? await db.from("fixed_expenses").update(row).eq("id", fixedId).select("id").single()
    : await db.from("fixed_expenses").insert(row).select("id").single();
  if (saved.error) return { ...SAVE_ERROR, values };

  if (separated.value !== null) {
    const { error } = await db.rpc("set_pocket_opening", {
      p_pocket: await pocketOf(db, "fixed_expense_id", saved.data.id),
      p_amount: separated.value,
    });
    if (error) return { ...SAVE_ERROR, values };
  }

  finish(stepPath(3));
}

export async function deleteFixedExpense(id: string): Promise<void> {
  const { db } = await openStep(3);
  await db.from("fixed_expenses").delete().eq("id", idSchema.parse(id));
  finish(stepPath(3));
}

// --- Paso 4: tarjeta de crédito ---------------------------------------------

/** Lo que se debe en la tarjeta es la suma de sus compras y avances: se recalcula al cambiarlos. */
async function syncCardDebt(db: Db) {
  const card = await getCard(db);
  if (!card) return;
  const { error } = await db.rpc("set_opening_balance", {
    p_kind: "credit_card",
    p_amount: cardDebt(card.plans),
  });
  if (error) throw new Error(`No se pudo actualizar la deuda de la tarjeta: ${error.message}`);
}

export async function saveCard(_previous: FormState, formData: FormData): Promise<FormState> {
  const { user, db } = await openStep(4);
  const values = readForm(formData, [
    "statementDay",
    "paymentDay",
    "monthlyRate",
    "split",
    "separated",
  ]);

  const parsed = cardSchema.safeParse(values);
  const separated = readSeparated(user, values.separated);
  if (!parsed.success || separated.value === undefined) {
    return {
      errors: {
        ...(parsed.success ? {} : firstFieldErrors(parsed.error)),
        ...(separated.value === undefined && { separated: SEPARATED_INVALID }),
      },
      values,
    };
  }

  const card = await getCard(db);
  const rate = resolveCardRate(parsed.data.monthlyRate);
  const { error } = await db.rpc("save_credit_card", {
    p_statement_day: parsed.data.statementDay,
    p_payment_day: parsed.data.paymentDay,
    p_monthly_rate: rate.monthlyRate,
    p_rate_is_estimated: rate.isEstimated,
    p_debt: cardDebt(card?.plans ?? []),
  });
  if (error) return { ...SAVE_ERROR, values };
  const { error: splitError } = await db
    .from("credit_cards")
    .update({
      split: parsed.data.split,
      ...(separated.value !== null && { opening_separated: separated.value }),
    })
    .eq("user_id", user.id);
  if (splitError) return { ...SAVE_ERROR, values };

  // «Agregar» guarda la tarjeta y abre el formulario de lo que se debe.
  if (formData.get("intent") === "add-plan") finish(NEW_PLAN_PATH);

  await markStepDone(db, user, 4);
  finish(pathAfterStep(4, user));
}

export async function savePlan(
  id: string | null,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { db } = await openStep(4);
  const values = readForm(formData, ["principal", "name", "kind", "installmentsCount"]);

  const parsed = planSchema.safeParse(values);
  if (!parsed.success) return { errors: firstFieldErrors(parsed.error), values };

  const card = await getCard(db);
  if (!card) redirect(stepPath(4));

  const row = {
    name: parsed.data.name,
    kind: parsed.data.kind,
    principal: parsed.data.principal,
    installments_count: parsed.data.installmentsCount,
  };
  const { error } = id
    ? await db.from("installment_plans").update(row).eq("id", idSchema.parse(id))
    : await db
        .from("installment_plans")
        .insert({ ...row, credit_card_id: card.id, is_initial: true });
  if (error) return { ...SAVE_ERROR, values };

  await syncCardDebt(db);
  finish(stepPath(4));
}

export async function deletePlan(id: string): Promise<void> {
  const { db } = await openStep(4);
  await db.from("installment_plans").delete().eq("id", idSchema.parse(id));
  await syncCardDebt(db);
  finish(stepPath(4));
}

// --- Paso 5: deudas ---------------------------------------------------------

export async function saveDebt(
  id: string | null,
  back: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { user, db } = await openStep(5);
  const values = readForm(formData, [
    "originalAmount",
    "name",
    "paymentType",
    "dueDate",
    "installmentAmount",
    "paymentDay",
    "installmentsRemaining",
    "monthlyRate",
    "split",
    "separated",
  ]);

  const parsed = debtSchema.safeParse(values);
  const separated = readSeparated(user, values.separated);
  if (!parsed.success || separated.value === undefined) {
    return {
      errors: {
        ...(parsed.success ? {} : firstFieldErrors(parsed.error)),
        ...(separated.value === undefined && { separated: SEPARATED_INVALID }),
      },
      values,
    };
  }
  const debt = parsed.data;

  if (debt.dueDate && compareDates(debt.dueDate, todayInTimeZone(user.timeZone)) < 0) {
    return { errors: { dueDate: "Elige una fecha que no haya pasado." }, values };
  }

  const row = {
    name: debt.name,
    original_amount: debt.originalAmount,
    payment_type: debt.paymentType,
    due_date: debt.dueDate ? formatIsoDate(debt.dueDate) : null,
    installment_amount: debt.installmentAmount,
    payment_day: debt.paymentDay,
    installments_remaining: debt.installmentsRemaining,
    monthly_rate: debt.monthlyRate,
    split: debt.split,
    ...(separated.value !== null && { opening_separated: separated.value }),
  };
  const { error } = id
    ? await db.from("debts").update(row).eq("id", idSchema.parse(id))
    : await db.from("debts").insert(row);
  if (error) return { ...SAVE_ERROR, values };

  // Desde Deudas vuelve allá; desde la configuración, a su lista.
  finish(back === DEBTS_PATH ? DEBTS_PATH : stepPath(5));
}

/** Borrar una deuda. Sus pagos quedan como gastos de la cuenta o el efectivo. */
export async function deleteDebt(id: string, back: string): Promise<void> {
  const { db } = await openStep(5);
  await db.from("debts").delete().eq("id", idSchema.parse(id));
  finish(back === DEBTS_PATH ? DEBTS_PATH : stepPath(5));
}

// --- Paso 6: metas ----------------------------------------------------------

export async function saveGoal(
  id: string | null,
  back: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { user, db } = await openStep(6);
  const values = readForm(formData, [
    "targetAmount",
    "name",
    "targetDate",
    "contribution",
    "split",
    "separated",
  ]);

  const parsed = goalSchema.safeParse(values);
  const separated = readSeparated(user, values.separated);
  if (!parsed.success || separated.value === undefined) {
    return {
      errors: {
        ...(parsed.success ? {} : firstFieldErrors(parsed.error)),
        ...(separated.value === undefined && { separated: SEPARATED_INVALID }),
      },
      values,
    };
  }
  const goal = parsed.data;
  const goalId = id ? idSchema.parse(id) : null;

  if (goal.targetDate && compareDates(goal.targetDate, todayInTimeZone(user.timeZone)) < 0) {
    return { errors: { targetDate: "Elige una fecha que no haya pasado." }, values };
  }

  const row = {
    name: goal.name,
    target_amount: goal.targetAmount,
    target_date: goal.targetDate ? formatIsoDate(goal.targetDate) : null,
    contribution: goal.contribution,
    split: goal.split,
  };
  const saved = goalId
    ? await db.from("goals").update(row).eq("id", goalId).select("id").single()
    : await db.from("goals").insert(row).select("id").single();
  if (saved.error) return { ...SAVE_ERROR, values };

  if (separated.value !== null) {
    const { error } = await db.rpc("set_pocket_opening", {
      p_pocket: await pocketOf(db, "goal_id", saved.data.id),
      p_amount: separated.value,
    });
    if (error) return { ...SAVE_ERROR, values };
  }

  // Vuelve a Metas, o a la lista del paso 6 para poder agregar otra.
  finish(back === GOALS_PATH ? GOALS_PATH : stepPath(6));
}

export async function deleteGoal(id: string, back: string): Promise<void> {
  const { db } = await openStep(6);
  await db.from("goals").delete().eq("id", idSchema.parse(id));
  finish(back === GOALS_PATH ? GOALS_PATH : stepPath(6));
}

// --- Paso 7: presupuestos ---------------------------------------------------

/**
 * El presupuesto de una categoría: lo máximo que quiere gastar en ella por quincena. Si eligió
 * «Nueva categoría», la crea con ese presupuesto. Si al editar cambió de categoría, la de antes
 * queda sin presupuesto.
 */
export async function saveBudget(
  id: string | null,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { user, db } = await openStep(7);
  if (user.onboardingCompleted) redirect(SETTINGS_PATH);
  const values = readForm(formData, ["amount", "categoryId", "newName", "isAnt"]);

  const parsed = budgetSchema.safeParse(values);
  if (!parsed.success) return { errors: firstFieldErrors(parsed.error), values };
  const { amount, newName, isAnt } = parsed.data;
  let { categoryId } = parsed.data;

  if (categoryId === NEW_CATEGORY) {
    // El presupuesto se pone después con un update: la base no deja crearla con él.
    const { data, error } = await db
      .from("categories")
      .insert({ name: newName, kind: "expense", icon: "otros", is_ant: isAnt })
      .select("id")
      .single();
    if (error?.code === "23505") {
      return {
        errors: { newName: "Ya tienes una categoría con ese nombre: elígela en la lista." },
        values,
      };
    }
    if (error) return { ...SAVE_ERROR, values };
    categoryId = data.id;
  }

  const { data, error } = await db
    .from("categories")
    .update({ opening_budget: amount })
    .eq("id", categoryId)
    .eq("kind", "expense")
    .is("archived_at", null)
    .select("id");
  if (error) return { ...SAVE_ERROR, values };
  if (data.length === 0) return { errors: { categoryId: "Elige una categoría." }, values };

  if (id && id !== categoryId) await clearBudget(db, id);
  finish(stepPath(7));
}

export async function deleteBudget(id: string): Promise<void> {
  const { db } = await openStep(7);
  await clearBudget(db, idSchema.parse(id));
  finish(stepPath(7));
}

async function clearBudget(db: Db, id: string) {
  const { error } = await db.from("categories").update({ opening_budget: null }).eq("id", id);
  if (error) throw new Error(`No se pudo quitar el presupuesto: ${error.message}`);
}

// --- Resumen: ajustar lo separado --------------------------------------------

const adjustSchema = z.object({
  kind: z.enum(["fixed", "goal", "card", "debt"]),
  id: z.uuid().or(z.literal("")),
});

/** Ajustar desde el resumen lo que ya estaba separado para algo. */
export async function saveSeparated(_previous: FormState, formData: FormData): Promise<FormState> {
  const { user, db } = await openStep(LAST_STEP);
  if (user.onboardingCompleted) redirect(SETTINGS_PATH);
  const values = readForm(formData, ["kind", "id", "separated"]);

  const target = adjustSchema.safeParse(values);
  const amount = separatedSchema.safeParse(values.separated);
  if (!target.success) return { ...SAVE_ERROR, values };
  if (!amount.success) return { errors: { separated: SEPARATED_INVALID }, values };
  const { kind, id } = target.data;

  if (kind === "fixed" || kind === "goal") {
    const { error } = await db.rpc("set_pocket_opening", {
      p_pocket: await pocketOf(db, kind === "fixed" ? "fixed_expense_id" : "goal_id", id),
      p_amount: amount.data,
    });
    if (error) return { ...SAVE_ERROR, values };
  } else {
    const { error } =
      kind === "card"
        ? await db
            .from("credit_cards")
            .update({ opening_separated: amount.data })
            .eq("user_id", user.id)
        : await db.from("debts").update({ opening_separated: amount.data }).eq("id", id);
    if (error) return { ...SAVE_ERROR, values };
  }

  finish(SUMMARY_PATH);
}

// --- Avanzar, saltar y terminar ---------------------------------------------

/** «Continuar» de los pasos que son una lista, y «Saltar» de los opcionales. */
export async function completeStep(step: StepNumber): Promise<void> {
  const definition = STEPS.find((candidate) => candidate.number === step);
  // Los pasos obligatorios solo se completan guardando su formulario.
  if (!definition?.optional) redirect(stepPath(1));

  const { user, db } = await openStep(step);
  // Con gastos fijos que se pagan con tarjeta, la tarjeta no se puede saltar.
  if (step === 4 && (await needsCard(db))) redirect(stepPath(4));
  await markStepDone(db, user, step);
  finish(pathAfterStep(step, user));
}

/** «Empezar»: abre la quincena del último pago, da por terminado el recorrido y abre la app. */
export async function finishOnboarding(): Promise<void> {
  const { user, db } = await openStep(LAST_STEP);
  // Sin pasar por todos los pasos (hechos o saltados) no se puede terminar.
  if (user.onboardingStep < LAST_STEP) redirect(stepPath(LAST_STEP));

  if (!user.onboardingCompleted) {
    const { data: profile } = await db
      .from("profiles")
      .select("first_pay_on")
      .eq("id", user.id)
      .single();
    const receivedOn = profile?.first_pay_on ? parseIsoDate(profile.first_pay_on) : null;
    if (!receivedOn) redirect(stepPath(1));
    if (await needsCard(db)) redirect(stepPath(4));

    const { instance, expectedEndOn } = firstPeriodParams(receivedOn, user.payDays);
    const { error } = await db.rpc("finish_onboarding", {
      p_pay_month: payMonthIso(instance),
      p_pay_slot: instance.slot,
      p_expected_end_on: formatIsoDate(expectedEndOn),
    });
    if (error) throw new Error(`No se pudo terminar la configuración: ${error.message}`);
  }
  finish("/");
}
