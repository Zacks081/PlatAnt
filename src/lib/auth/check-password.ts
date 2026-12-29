import "server-only";

import type { FormState } from "@/lib/auth/form-state";
import { createClient } from "@/lib/supabase/server";

import { authMessages } from "./messages";
import { takeAttempt } from "./rate-limit";

/**
 * Comprueba la contraseña de quien ya entró, antes de algo delicado: una sesión abierta en un
 * celular prestado no basta. Devuelve el error para mostrar en `field`, o null si es la suya.
 */
export async function checkPassword(
  userId: string,
  field: string,
  password: string,
): Promise<FormState | null> {
  if (!password) return { errors: { [field]: "Escribe tu contraseña." } };
  if (!(await takeAttempt(`password:${userId}`, 5, 15))) {
    return { message: authMessages.tooManyAttempts };
  }

  const supabase = await createClient();
  const { data: account } = await supabase.auth.getUser();
  const email = account.user?.email;
  if (!email) return { message: authMessages.generic };
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error?.code === "invalid_credentials") {
    return { errors: { [field]: authMessages.wrongPassword } };
  }
  return error || data.user.id !== userId ? { message: authMessages.generic } : null;
}
