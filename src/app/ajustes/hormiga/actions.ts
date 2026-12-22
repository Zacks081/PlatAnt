"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { setFlash } from "@/lib/flash";
import { firstFieldErrors, readForm, type FormState } from "@/lib/forms";
import { MAX_AMOUNT, parseMoneyInput } from "@/lib/money-input";
import { openApp } from "@/lib/movements/data";
import { SETTINGS_PATH } from "@/lib/onboarding/steps";

const thresholdSchema = z.object({
  threshold: z
    .string()
    .transform(parseMoneyInput)
    .pipe(
      z
        .number({ error: "Escribe un valor." })
        .int()
        .min(1, "Escribe un valor mayor que cero.")
        .max(MAX_AMOUNT, "El valor es demasiado grande."),
    ),
});

/** Guarda hasta qué valor una compra puede contar como gasto hormiga. */
export async function saveAntThreshold(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const { user, db } = await openApp();
  const values = readForm(formData, ["threshold"]);
  const parsed = thresholdSchema.safeParse(values);
  if (!parsed.success) return { errors: firstFieldErrors(parsed.error), values };
  const { error } = await db
    .from("profiles")
    .update({ ant_threshold: parsed.data.threshold })
    .eq("id", user.id);
  if (error) return { message: "No pudimos guardar. Intenta de nuevo en un momento.", values };
  await setFlash("Límite de gastos hormiga guardado");
  revalidatePath("/", "layout");
  redirect(SETTINGS_PATH);
}
