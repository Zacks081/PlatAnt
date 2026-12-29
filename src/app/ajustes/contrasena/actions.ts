"use server";

import { redirect } from "next/navigation";

import { checkPassword } from "@/lib/auth/check-password";
import type { FormState } from "@/lib/auth/form-state";
import { newPasswordErrorMessage } from "@/lib/auth/messages";
import { isRecentRecovery } from "@/lib/auth/recovery";
import { getCurrentUser } from "@/lib/auth/session";
import { newPasswordSchema } from "@/lib/auth/validation";
import { setFlash } from "@/lib/flash";
import { firstFieldErrors, readForm } from "@/lib/forms";
import { createClient } from "@/lib/supabase/server";

/** Guarda la contraseña nueva y cierra las sesiones de los demás dispositivos. */
export async function changePassword(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  const form = readForm(formData, ["password", "newPassword"]);
  const parsed = newPasswordSchema.safeParse(form);
  if (!parsed.success) return { errors: firstFieldErrors(parsed.error) };

  const supabase = await createClient();
  const { data: session } = await supabase.auth.getClaims();
  if (!isRecentRecovery(session?.claims)) {
    const rejected = await checkPassword(user.id, "password", form.password);
    if (rejected) return rejected;
  }

  const { error } = await supabase.auth.updateUser({ password: parsed.data.newPassword });
  if (error) return { errors: { newPassword: newPasswordErrorMessage(error) } };
  await supabase.auth.signOut({ scope: "others" });

  await setFlash("Contraseña cambiada");
  redirect("/");
}
