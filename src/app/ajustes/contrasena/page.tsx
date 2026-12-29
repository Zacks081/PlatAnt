import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { AuthForm, type AuthField } from "@/components/auth/auth-form";
import { authLinkClass } from "@/components/auth/auth-screen";
import { PageHeader, Screen, ScreenFallback } from "@/components/onboarding/screen";
import { isRecentRecovery } from "@/lib/auth/recovery";
import { getCurrentUser } from "@/lib/auth/session";
import { PASSWORD_MIN_LENGTH } from "@/lib/auth/validation";
import { SETTINGS_PATH } from "@/lib/onboarding/steps";
import { createClient } from "@/lib/supabase/server";

import { changePassword } from "./actions";

export const metadata: Metadata = { title: "Cambiar contraseña" };

export default function PasswordPage() {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <Password />
    </Suspense>
  );
}

const current: AuthField = {
  name: "password",
  label: "Contraseña actual",
  type: "password",
  autoComplete: "current-password",
};
const next: AuthField = {
  name: "newPassword",
  label: "Contraseña nueva",
  type: "password",
  autoComplete: "new-password",
  hint: `Mínimo ${PASSWORD_MIN_LENGTH} caracteres, con letras y números.`,
};

async function Password() {
  await getCurrentUser();
  const { data } = await (await createClient()).auth.getClaims();
  const recovering = isRecentRecovery(data?.claims);
  return (
    <Screen>
      <PageHeader
        backHref={SETTINGS_PATH}
        backLabel="Volver a Ajustes"
        title={recovering ? "Pon tu contraseña nueva" : "Cambiar contraseña"}
      />
      <p className="px-1 text-muted-foreground">
        Al guardarla se cierra tu sesión en los demás dispositivos.
      </p>
      <AuthForm
        action={changePassword}
        submitLabel="Guardar contraseña"
        pendingLabel="Guardando…"
        fields={recovering ? [next] : [current, next]}
      />
      {!recovering && (
        <nav className="flex justify-center">
          <Link href="/recuperar" className={authLinkClass}>
            Olvidé mi contraseña actual
          </Link>
        </nav>
      )}
    </Screen>
  );
}
