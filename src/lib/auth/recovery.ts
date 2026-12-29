/** Cambiar la contraseña. Quien llega por el enlace del correo no escribe la anterior. */
export const PASSWORD_PATH = "/ajustes/contrasena";

/** Cuánto sirve haber abierto el enlace para poner la contraseña nueva. */
const RECOVERY_MINUTES = 15;

/**
 * Si la sesión se abrió hace poco con el enlace de recuperación. Sale de la sesión firmada por
 * Supabase (`amr`: con qué se entró y cuándo), así que el navegador no lo puede inventar.
 */
export function isRecentRecovery(claims: unknown, now = Date.now()): boolean {
  const amr = (claims as { amr?: unknown } | null | undefined)?.amr;
  return (
    Array.isArray(amr) &&
    amr.some(
      (entry) =>
        entry?.method === "recovery" &&
        typeof entry.timestamp === "number" &&
        now / 1000 - entry.timestamp < RECOVERY_MINUTES * 60,
    )
  );
}
