"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import type { FormState } from "@/lib/auth/form-state";
import { authMessages } from "@/lib/auth/messages";
import { takeResetAttempt } from "@/lib/auth/rate-limit";
import { resetRequestSchema } from "@/lib/auth/validation";
import { firstFieldErrors, readForm } from "@/lib/forms";
import { createClient } from "@/lib/supabase/server";

/**
 * Manda el enlace para poner una contraseña nueva. Contesta lo mismo si el correo tiene cuenta, si
 * no la tiene o si el envío falla: distinguirlos le diría a cualquiera quién usa la app.
 */
export async function requestPasswordReset(
  _previous: FormState,
  formData: FormData,
): Promise<FormState> {
  const values = readForm(formData, ["email"]);
  const parsed = resetRequestSchema.safeParse(values);
  if (!parsed.success) return { errors: firstFieldErrors(parsed.error), values };
  const { email } = parsed.data;
  if (!(await takeResetAttempt(email))) return { message: authMessages.tooManyAttempts, values };

  const supabase = await createClient();
  // Supabase solo acepta las direcciones de su lista, así que un `Origin` inventado no sirve.
  const origin = (await headers()).get("origin");
  const [{ error }] = await Promise.all([
    supabase.auth.resetPasswordForEmail(email, { redirectTo: `${origin}/recuperar/enlace` }),
    // Enviar un correo demora más que no enviarlo; con esta espera, la demora no da pistas.
    new Promise((resolve) => setTimeout(resolve, 2000)),
  ]);
  if (error) console.error("No se pudo enviar el enlace de recuperación:", error.code);

  redirect("/recuperar/enviado");
}
