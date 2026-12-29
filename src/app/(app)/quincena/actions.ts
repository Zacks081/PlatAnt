"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { addDays, compareDates, formatIsoDate, parseIsoDate, todayInTimeZone } from "@/lib/dates";
import { setFlash } from "@/lib/flash";
import { firstFieldErrors, readForm, type FormState } from "@/lib/forms";
import { moveSavings, pendingSavings } from "@/lib/goals/carry";
import { formatMoney } from "@/lib/money";
import { onDayLabel } from "@/lib/movements/format";
import { MAX_AMOUNT, parseMoneyInput } from "@/lib/money-input";
import { openApp } from "@/lib/movements/data";
import { paySchema, safeReturnPath } from "@/lib/movements/validation";
import { getCurrentPeriod } from "@/lib/pay-periods/data";
import {
  expectedEnd,
  instanceFromRow,
  instanceKey,
  matchPay,
  payMonthIso,
  payOptions,
} from "@/lib/pay-periods/schedule";
import { periodClosingPath } from "@/lib/pay-periods/spending";
import { payName, PAY_WINDOW_DAYS, PERIOD_WORDS, QUINCENA_PATH } from "@/lib/pay-periods/summary";

/**
 * Acciones de la quincena: «Me pagaron» y corregir o borrar ese pago.
 * Las fechas de pago las calcula la app; la base de datos abre la quincena, aparta, pasa la
 * plata a los bolsillos y registra los movimientos, todo de una vez.
 */

const SAVE_ERROR = "No pudimos guardar. Intenta de nuevo en un momento.";
const idSchema = z.uuid();

/**
 * Lo que devuelve «Me pagaron»: además de errores, puede pedir confirmar un pago repetido o, en
 * el primer pago, preguntar si lo que les tocaba a pagos anteriores ya estaba apartado.
 */
export type PayFormState = FormState & {
  confirm?: { message: string; key: string; label: string };
  prior?: { message: string };
};

function finish(path: string): never {
  revalidatePath("/", "layout");
  redirect(path);
}

/** Registrar un pago: sube la cuenta o el efectivo, abre la quincena nueva y aparta lo que le toca. */
export async function registerPay(
  _previous: PayFormState,
  formData: FormData,
): Promise<PayFormState> {
  const { user, db } = await openApp();
  const values = readForm(formData, [
    "amount",
    "date",
    "pocket",
    "instance",
    "confirm",
    "prior",
    "priorSource",
  ]);

  const parsed = paySchema.safeParse(values);
  if (!parsed.success) return { errors: firstFieldErrors(parsed.error), values };
  const { amount, date, pocket } = parsed.data;
  const today = todayInTimeZone(user.timeZone);
  if (compareDates(date, today) > 0) {
    return { errors: { date: "La fecha no puede ser después de hoy." }, values };
  }

  const last = await getCurrentPeriod(db);
  if (last && compareDates(date, parseIsoDate(last.started_on)!) < 0) {
    return {
      errors: {
        date: `Tu último pago llegó ${onDayLabel(last.started_on, today)}: esta fecha va antes.`,
      },
      values,
    };
  }

  // La quincena la propone la app (la que sigue a la última, o la que se esperaba) y el
  // usuario la puede cambiar entre las que tienen sentido para esa fecha.
  const lastInstance = last ? instanceFromRow(last) : null;
  const { suggested, options } = payOptions(date, lastInstance, user.payDays);
  const instance = values.instance
    ? options.find((option) => String(instanceKey(option)) === values.instance)
    : suggested;
  if (!instance) {
    return { errors: { instance: "Elige de qué quincena es este pago." }, values };
  }

  // Si la fecha queda más cerca del pago que ya se registró, puede ser un registro repetido:
  // antes de abrir otra quincena, se pregunta.
  const key = String(instanceKey(instance));
  const { duplicateOf } = matchPay(date, lastInstance, user.payDays);
  const early =
    last && compareDates(date, addDays(parseIsoDate(last.expected_end_on)!, -PAY_WINDOW_DAYS)) < 0;
  if (last && (duplicateOf || early) && values.confirm !== key) {
    const proposed = payName(instance, user.payDays);
    return {
      values: { ...values, confirm: "" },
      confirm: {
        key,
        message: duplicateOf
          ? `Ya registraste ${payName(duplicateOf, user.payDays)}, que llegó ${onDayLabel(last.started_on, today)}. ¿Este pago es ${proposed}?`
          : `Este pago llegó antes de lo esperado. ¿Confirmas que es ${proposed}?`,
        label: `Sí, es ${proposed}`,
      },
    };
  }

  // Antes de abrir la quincena nueva: lo que la anterior tenía separado para las metas.
  const savings = last ? await pendingSavings(db, user, last.id, formatIsoDate(date)) : [];

  const { data: periodId, error } = await db.rpc("open_pay_period", {
    p_amount: amount,
    p_received_on: formatIsoDate(date),
    p_pay_month: payMonthIso(instance),
    p_pay_slot: instance.slot,
    p_expected_end_on: formatIsoDate(expectedEnd(instance, date, user.payDays)),
    p_pocket_kind: pocket,
    // En el primer pago, si no se ha respondido, la base de datos avisa (PA428) cuánto les
    // tocaba a pagos anteriores y aquí se pregunta.
    p_prior_covered: ["included", "separate"].includes(values.prior),
    p_ask_prior: !["included", "separate", "no"].includes(values.prior),
    p_prior_source: values.priorSource === "cash" ? "cash" : "account",
    p_prior_in_balance: values.prior === "included",
  });
  const money = (value: number) => formatMoney(value, { currency: user.currency });
  if (error?.code === "PA428") {
    return {
      values: { ...values, prior: "" },
      prior: {
        message: `Para los gastos fijos que vienen, ${money(Number(error.details))} debían salir de tu pago anterior. ¿Ya tienes esa plata guardada?`,
      },
    };
  }
  if (error?.code === "PA409") return { message: "Ese pago ya está registrado.", values };
  if (error || !periodId) return { message: SAVE_ERROR, values };

  // Lo que la quincena pasó sola de la cuenta a los bolsillos.
  const { data: rows } = await db
    .from("movements")
    .select("amount")
    .eq("pay_period_id", periodId)
    .eq("origin", "set_aside")
    .eq("fixed_prior", false);
  const saved = last && savings.length > 0 && (await moveSavings(db, last, periodId, savings));
  const savedTotal = savings.reduce((sum, row) => sum + row.amount, 0);
  const count = rows?.length ?? 0;
  const total = (rows ?? []).reduce((sum, row) => sum + row.amount, 0);
  const moved = [
    count > 0 && `${money(total)} a ${count} ${count === 1 ? "bolsillo" : "bolsillos"}`,
    saved && `${money(savedTotal)} a tus metas`,
  ].filter(Boolean);
  const failed =
    savedTotal > 0 && !saved
      ? `. No pudimos pasar ${money(savedTotal)} a tus metas: hazlo desde Metas`
      : "";
  await setFlash(
    (moved.length > 0
      ? `${PERIOD_WORDS[user.payFrequency].opened}: pasamos ${moved.join(" y ")}`
      : `Pago de ${money(amount)} guardado`) + failed,
  );
  finish(last ? periodClosingPath(last.id) : QUINCENA_PATH);
}

/** Corregir el valor, la fecha o el bolsillo del último pago. */
export async function updatePay(
  periodId: string,
  back: string,
  _previous: PayFormState,
  formData: FormData,
): Promise<PayFormState> {
  const { user, db } = await openApp();
  const values = readForm(formData, ["amount", "date", "pocket"]);

  const parsed = paySchema.safeParse(values);
  if (!parsed.success) return { errors: firstFieldErrors(parsed.error), values };
  if (compareDates(parsed.data.date, todayInTimeZone(user.timeZone)) > 0) {
    return { errors: { date: "La fecha no puede ser después de hoy." }, values };
  }

  const last = await getCurrentPeriod(db);
  if (last?.id !== periodId) return { message: "Solo puedes corregir tu último pago.", values };
  const { error } = await db.rpc("update_pay_period", {
    p_id: idSchema.parse(periodId),
    p_amount: parsed.data.amount,
    p_received_on: formatIsoDate(parsed.data.date),
    p_pocket_kind: parsed.data.pocket,
    p_expected_end_on: formatIsoDate(
      expectedEnd(instanceFromRow(last), parsed.data.date, user.payDays),
    ),
  });
  if (error?.code === "PA409") return { message: "Solo puedes corregir tu último pago.", values };
  if (error?.code === "PA423") {
    return {
      message: "Ya usaste plata que se separó con este pago. Borra primero esos movimientos.",
      values,
    };
  }
  if (error?.code === "23514") {
    return {
      errors: { date: "Esa fecha no sirve: va antes de tu pago anterior o del siguiente." },
      values,
    };
  }
  if (error) return { message: SAVE_ERROR, values };

  await setFlash(
    `Pago de ${formatMoney(parsed.data.amount, { currency: user.currency })} actualizado`,
  );
  finish(safeReturnPath(back));
}

/** Borrar el último pago: se van el ingreso, la quincena y sus apartados. */
export async function deletePay(periodId: string, back: string): Promise<void> {
  const { db } = await openApp();
  const { error } = await db.rpc("delete_pay_period", { p_id: idSchema.parse(periodId) });
  if (error?.code === "PA423") {
    await setFlash("Ya usaste plata que se separó con este pago. Borra primero esos movimientos.");
    finish(safeReturnPath(back));
  }
  await setFlash(error ? "No pudimos borrar el pago." : "Pago borrado");
  finish(error ? safeReturnPath(back) : QUINCENA_PATH);
}

const budgetSchema = z.object({
  category: z.uuid("Elige una categoría."),
  amount: z
    .string()
    .transform(parseMoneyInput)
    .pipe(
      z
        .number({ error: "Escribe un presupuesto." })
        .int()
        .min(0)
        .max(MAX_AMOUNT, "El presupuesto es demasiado grande."),
    ),
});

export async function saveBudget(
  periodId: string,
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { db } = await openApp();
  const values = readForm(formData, ["category", "amount"]);
  const parsed = budgetSchema.safeParse(values);
  if (!parsed.success) return { errors: firstFieldErrors(parsed.error), values };
  if ((await getCurrentPeriod(db))?.id !== periodId) {
    return { message: "Cambió la quincena. Vuelve a abrirla para guardar el presupuesto.", values };
  }
  const { error } = await db.rpc("save_period_budget", {
    p_period: periodId,
    p_category: parsed.data.category,
    p_amount: parsed.data.amount,
  });
  if (error?.code === "PGRST202")
    return { message: "Actualiza la base para habilitar los presupuestos.", values };
  if (error) return { message: SAVE_ERROR, values };
  await setFlash(parsed.data.amount ? "Presupuesto guardado" : "Quitaste el presupuesto");
  finish(`${QUINCENA_PATH}#presupuestos`);
}
