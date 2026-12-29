"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { compareDates, formatIsoDate, todayInTimeZone } from "@/lib/dates";
import { setFlash } from "@/lib/flash";
import { firstFieldErrors, readForm, type FormState } from "@/lib/forms";
import { formatMoney } from "@/lib/money";
import { POCKET_LABELS } from "@/lib/movements/format";
import { openApp } from "@/lib/movements/data";
import { pocketMoneySchema } from "@/lib/movements/validation";
import { fixedPocketPath } from "@/lib/pockets/fixed";

/**
 * Acciones para reservar, liberar o pagar desde la cuenta o el efectivo que respalda el bolsillo.
 */

const SAVE_ERROR = "No pudimos guardar. Intenta de nuevo en un momento.";
const idSchema = z.uuid();
const sourceSchema = z.enum(["account", "cash"], "Elige cuenta o efectivo.");
const fundedAmountSchema = pocketMoneySchema.extend({ source: sourceSchema });

/** Lo que devuelve «Pagar»: además de errores, puede avisar que el bolsillo no alcanza. */
export type PocketFormState = FormState & {
  shortfall?: { message: string; label: string };
};

function finish(path: string): never {
  revalidatePath("/", "layout");
  redirect(path);
}

/** Reservar plata o liberarla en el mismo medio físico. */
export async function movePocketMoney(
  fixedExpenseId: string,
  into: boolean,
  _previous: PocketFormState,
  formData: FormData,
): Promise<PocketFormState> {
  const { user, db } = await openApp();
  const values = readForm(formData, ["amount", "date", "source"]);
  const parsed = fundedAmountSchema.safeParse(values);
  if (!parsed.success) return { errors: firstFieldErrors(parsed.error), values };
  const { amount, date, source } = parsed.data;
  if (compareDates(date, todayInTimeZone(user.timeZone)) > 0) {
    return { errors: { date: "La fecha no puede ser después de hoy." }, values };
  }

  const id = idSchema.parse(fixedExpenseId);
  const { error } = await db.rpc("move_fixed_pocket", {
    p_fixed_expense: id,
    p_amount: amount,
    p_occurred_on: formatIsoDate(date),
    p_into_pocket: into,
    p_source: source,
  });
  if (error?.code === "PA402") {
    return {
      errors: {
        amount: into
          ? "No tienes tanta plata libre ahí. Escribe un valor menor o elige otro lugar."
          : "No tienes tanta plata separada ahí. Escribe un valor menor.",
      },
      values,
    };
  }
  if (error) return { message: SAVE_ERROR, values };

  const money = formatMoney(amount, { currency: user.currency });
  await setFlash(
    into ? `Separaste ${money}` : `Sacaste ${money} a ${POCKET_LABELS[source].toLowerCase()}`,
  );
  finish(fixedPocketPath(id));
}

/**
 * Pagar un vencimiento desde su bolsillo y completar desde el medio elegido si hace falta.
 */
export async function payFromPocket(
  fixedExpenseId: string,
  dueOn: string,
  _previous: PocketFormState,
  formData: FormData,
): Promise<PocketFormState> {
  const { user, db } = await openApp();
  const values = readForm(formData, ["amount", "date", "cover", "source"]);
  const parsed = fundedAmountSchema.safeParse(values);
  if (!parsed.success) return { errors: firstFieldErrors(parsed.error), values };
  const { amount, date, source } = parsed.data;
  if (compareDates(date, todayInTimeZone(user.timeZone)) > 0) {
    return { errors: { date: "La fecha no puede ser después de hoy." }, values };
  }

  const id = idSchema.parse(fixedExpenseId);
  const money = (value: number) => formatMoney(value, { currency: user.currency });

  const { error } = await db.rpc("pay_fixed_expense", {
    p_fixed_expense: id,
    p_amount: amount,
    p_occurred_on: formatIsoDate(date),
    p_cover_from_account: values.cover === source,
    p_due_on: dueOn,
    p_source: source,
  });
  if (error?.code === "PA402") {
    const missing = Number(error.details);
    const freeMoney =
      source === "account" ? "la plata libre de tu cuenta" : "tu plata libre en efectivo";
    return {
      values: { ...values, cover: "" },
      shortfall: {
        message: `Separaste ${money(Math.max(0, amount - missing))} y te faltan ${money(missing)} para este pago. ¿Los sacamos de ${freeMoney}?`,
        label: "Sí, completar el pago",
      },
    };
  }
  if (error?.code === "PA409") return { message: "Ya registraste este pago.", values };
  if (error?.code === "PA422")
    return {
      message: "No te alcanza la plata para este pago. Elige otro lugar o revisa tu saldo.",
      values,
    };
  if (error) return { message: SAVE_ERROR, values };

  const { data: fixed } = await db.from("fixed_expenses").select("name").eq("id", id).maybeSingle();
  await setFlash(`${fixed?.name ?? "Gasto"} pagado: ${money(amount)}`);
  finish(fixedPocketPath(id));
}
