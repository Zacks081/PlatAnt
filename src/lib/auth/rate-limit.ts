import "server-only";

import { createHash } from "node:crypto";

import { headers } from "next/headers";

import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Límite de intentos. Se cuenta en la base de datos porque el servidor corre en varias copias que
 * no comparten memoria. Si no se puede contar, falla: es mejor no dejar pasar que no saber.
 */
export async function takeAttempt(key: string, limit: number, minutes: number): Promise<boolean> {
  const { data, error } = await createAdminClient().rpc("take_attempt", {
    p_key: key,
    p_limit: limit,
    p_minutes: minutes,
  });
  if (error) throw new Error(`No se pudo contar el intento: ${error.message}`);
  return data;
}

const hash = (text: string) => createHash("sha256").update(text).digest("hex");

const LOGIN_WINDOW_MINUTES = 15;

/** Quién intenta entrar: Vercel pone la dirección real y no deja que el visitante la cambie. */
async function clientIp() {
  return (await headers()).get("x-forwarded-for")?.split(",")[0].trim() || "desconocida";
}

/**
 * Si se puede intentar entrar con ese correo. El primer límite es corto y por correo y dirección;
 * los otros frenan a quien prueba muchos correos o cambia de dirección, y son más altos para que
 * nadie bloquee fácil la cuenta de otra persona.
 */
export async function takeLoginAttempt(email: string): Promise<boolean> {
  const ip = await clientIp();
  return (
    (await takeAttempt(`login:${hash(`${ip}|${email}`)}`, 5, LOGIN_WINDOW_MINUTES)) &&
    (await takeAttempt(`login-ip:${hash(ip)}`, 30, LOGIN_WINDOW_MINUTES)) &&
    (await takeAttempt(`login-email:${hash(email)}`, 30, LOGIN_WINDOW_MINUTES))
  );
}

/** Entró bien: sus intentos fallidos de antes ya no cuentan. */
export async function clearLoginAttempts(email: string): Promise<void> {
  const ip = await clientIp();
  await createAdminClient()
    .from("rate_limits")
    .delete()
    .in("key", [`login:${hash(`${ip}|${email}`)}`, `login-email:${hash(email)}`]);
}

/** Crear cuentas, cuando el registro esté abierto. */
export async function takeSignUpAttempt(): Promise<boolean> {
  return takeAttempt(`signup-ip:${hash(await clientIp())}`, 10, 60);
}

/**
 * Pedir el enlace para recuperar la contraseña. El límite por correo evita que alguien le llene el
 * buzón a otra persona.
 */
export async function takeResetAttempt(email: string): Promise<boolean> {
  return (
    (await takeAttempt(`reset-ip:${hash(await clientIp())}`, 10, 60)) &&
    (await takeAttempt(`reset-email:${hash(email)}`, 3, 60))
  );
}
