/**
 * La sesión viaja en cookies que el código de la página no puede leer (`httpOnly`): si algún día
 * se colara un script ajeno, no podría llevársela. El navegador nunca habla directo con Supabase.
 */
export const sessionCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
} as const;
