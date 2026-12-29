"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import type { PocketFormState } from "@/app/bolsillos/actions";
import { compareDates, formatIsoDate, todayInTimeZone } from "@/lib/dates";
import { setFlash } from "@/lib/flash";
import { firstFieldErrors, readForm } from "@/lib/forms";
import { GOALS_PATH } from "@/lib/goals/paths";
import { formatMoney } from "@/lib/money";
import { openApp } from "@/lib/movements/data";
import { POCKET_LABELS } from "@/lib/movements/format";
import { pocketMoneySchema } from "@/lib/movements/validation";

const schema = pocketMoneySchema.extend({
  source: z.enum(["account", "cash"], "Elige cuenta o efectivo."),
});

/**
 * Aportar a una meta (traslado de la cuenta o el efectivo a su bolsillo) o sacar de ella (el
 * traslado de vuelta). Solo se saca lo que entró desde ese medio.
 */
export async function moveGoalMoney(
  goalId: string,
  into: boolean,
  _previous: PocketFormState,
  formData: FormData,
): Promise<PocketFormState> {
  const { user, db } = await openApp();
  const values = readForm(formData, ["amount", "date", "source"]);
  const parsed = schema.safeParse(values);
  if (!parsed.success) return { errors: firstFieldErrors(parsed.error), values };
  const { amount, date, source } = parsed.data;
  if (compareDates(date, todayInTimeZone(user.timeZone)) > 0) {
    return { errors: { date: "La fecha no puede ser después de hoy." }, values };
  }

  const [{ data: goal }, { data: cash }] = await Promise.all([
    db.from("pockets").select("id").eq("goal_id", z.uuid().parse(goalId)).maybeSingle(),
    db.from("pockets").select("id").eq("kind", source).maybeSingle(),
  ]);
  if (!goal || !cash) return { message: "Esa meta ya no existe.", values };

  if (!into) {
    const { data: funds, error } = await db.rpc("fixed_pocket_funds", {
      p_pocket: goal.id,
      p_kind: source,
    });
    if (error) return { message: "No pudimos guardar. Intenta de nuevo en un momento.", values };
    if (amount > Number(funds)) {
      return {
        errors: { amount: "No tienes tanto ahorrado ahí. Escribe un valor menor." },
        values,
      };
    }
  }

  const { error } = await db.from("movements").insert({
    kind: "transfer",
    origin: "manual",
    amount,
    occurred_on: formatIsoDate(date),
    pocket_id: into ? cash.id : goal.id,
    to_pocket_id: into ? goal.id : cash.id,
  });
  if (error) return { message: "No pudimos guardar. Intenta de nuevo en un momento.", values };

  const money = formatMoney(amount, { currency: user.currency });
  await setFlash(
    into ? `Aportaste ${money}` : `Sacaste ${money} a ${POCKET_LABELS[source].toLowerCase()}`,
  );
  revalidatePath("/", "layout");
  redirect(GOALS_PATH);
}
