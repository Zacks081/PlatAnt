"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import type { FormState } from "@/lib/auth/form-state";
import { authMessages } from "@/lib/auth/messages";
import { takeAttempt } from "@/lib/auth/rate-limit";
import { getCurrentUser } from "@/lib/auth/session";
import { setFlash } from "@/lib/flash";
import { readForm } from "@/lib/forms";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * Borra la cuenta y todo lo suyo. Pide la contraseña: una sesión abierta en un celular prestado no
 * basta. Al irse el usuario, la base de datos borra en cadena todas sus filas.
 */
export async function deleteAccount(_previous: FormState, formData: FormData): Promise<FormState> {
  const user = await getCurrentUser();
  const { password } = readForm(formData, ["password"]);
  if (!password) return { errors: { password: "Escribe tu contraseña." } };
  if (!(await takeAttempt(`delete:${user.id}`, 5, 15))) {
    return { message: authMessages.tooManyAttempts };
  }

  const supabase = await createClient();
  const { data: account } = await supabase.auth.getUser();
  const email = account.user?.email;
  if (!email) return { message: authMessages.generic };
  const { data: checked, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error?.code === "invalid_credentials") {
    return { errors: { password: "Esa no es tu contraseña." } };
  }
  if (error || checked.user.id !== user.id) return { message: authMessages.generic };

  const { error: deleteError } = await createAdminClient().auth.admin.deleteUser(user.id);
  if (deleteError) return { message: authMessages.generic };

  await supabase.auth.signOut({ scope: "local" });
  await setFlash("Borramos tu cuenta y todos tus datos");
  revalidatePath("/", "layout");
  redirect("/entrar");
}
