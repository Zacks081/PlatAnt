import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { getSupabasePublicEnv } from "@/lib/env";

import { sessionCookieOptions } from "./cookie-options";

/**
 * Páginas para quien no ha entrado. Sin sesión, son las únicas que se pueden abrir;
 * con sesión, no tienen sentido y mandan al inicio.
 */
const GUEST_PATHS = ["/entrar", "/registro"];

/** Recuperar la contraseña sirve con o sin sesión: también se olvida estando adentro. */
const OPEN_PATHS = ["/recuperar"];

const matches = (paths: string[], pathname: string) =>
  paths.some((path) => pathname === path || pathname.startsWith(`${path}/`));

/**
 * Corre antes de cada página: renueva la sesión si está por vencer y decide si
 * la persona puede seguir. Es el primer filtro; cada página y cada acción
 * vuelven a comprobar la sesión por su cuenta (ver src/lib/auth/session.ts).
 */
export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });
  const { url, publishableKey } = getSupabasePublicEnv();

  const supabase = createServerClient(url, publishableKey, {
    cookieOptions: sessionCookieOptions,
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        // La sesión renovada va a la petición (para las páginas) y a la respuesta (para el navegador).
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options),
        );
        // Evita que algún intermediario guarde una respuesta con la sesión de alguien.
        Object.entries(headers).forEach(([key, value]) => response.headers.set(key, value));
      },
    },
  });

  // getClaims comprueba la firma de la sesión; no confía en la cookie tal cual.
  const { data } = await supabase.auth.getClaims();
  const isSignedIn = Boolean(data?.claims);
  const { pathname } = request.nextUrl;

  const redirectTo = (path: string) => {
    const target = request.nextUrl.clone();
    target.pathname = path;
    target.search = "";
    const redirect = NextResponse.redirect(target);
    // Conserva las cookies y cabeceras de la sesión recién renovada.
    response.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie));
    for (const header of ["cache-control", "expires", "pragma"]) {
      const value = response.headers.get(header);
      if (value) redirect.headers.set(header, value);
    }
    return redirect;
  };

  const isGuestPath = matches(GUEST_PATHS, pathname);
  if (!isSignedIn && !isGuestPath && !matches(OPEN_PATHS, pathname)) return redirectTo("/entrar");
  if (isSignedIn && isGuestPath) return redirectTo("/");

  return response;
}
