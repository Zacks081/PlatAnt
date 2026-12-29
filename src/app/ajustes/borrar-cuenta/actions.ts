"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { checkPassword } from "@/lib/auth/check-password";
import type { FormState } from "@/lib/auth/form-state";
import { authMessages } from "@/lib/auth/messages";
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
  const rejected = await checkPassword(user.id, "password", password);
  if (rejected) return rejected;

  const { error: deleteError } = await createAdminClient().auth.admin.deleteUser(user.id);
  if (deleteError) return { message: authMessages.generic };

  const supabase = await createClient();
  await supabase.auth.signOut({ scope: "local" });
  await setFlash("Borramos tu cuenta y todos tus datos");
  revalidatePath("/", "layout");
  redirect("/entrar");
}
