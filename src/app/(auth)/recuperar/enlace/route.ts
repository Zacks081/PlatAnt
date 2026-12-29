import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";

import { PASSWORD_PATH } from "@/lib/auth/recovery";
import { createClient } from "@/lib/supabase/server";

/**
 * Aquí llega el enlace del correo, después de que Supabase lo comprueba. El código solo sirve en el
 * navegador que pidió el enlace, porque ahí quedó guardada la otra mitad: robarse el enlace no basta.
 */
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  if (!code) redirect("/recuperar/vencido");
  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  redirect(error ? "/recuperar/vencido" : PASSWORD_PATH);
}
