import type { Metadata } from "next";
import { Suspense } from "react";

import { AuthForm } from "@/components/auth/auth-form";
import { PageHeader, Screen, ScreenFallback } from "@/components/onboarding/screen";
import { getCurrentUser } from "@/lib/auth/session";
import { SETTINGS_PATH } from "@/lib/onboarding/steps";

import { deleteAccount } from "./actions";

export const metadata: Metadata = { title: "Borrar mi cuenta" };

export default function DeleteAccountPage() {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <DeleteAccount />
    </Suspense>
  );
}

async function DeleteAccount() {
  await getCurrentUser();
  return (
    <Screen>
      <PageHeader backHref={SETTINGS_PATH} backLabel="Volver a Ajustes" title="Borrar mi cuenta" />
      <section className="flex flex-col gap-2 rounded-[28px] border border-estado-malo-borde bg-estado-malo-fondo p-5">
        <p className="font-display text-lg font-semibold">Se borra todo y no se puede recuperar</p>
        <p className="text-sm text-estado-malo-texto">
          Tus movimientos, bolsillos, gastos fijos, tarjeta, deudas, metas, alertas y la
          conversación con el asistente. La plata que tienes en el banco y en efectivo no cambia.
        </p>
      </section>
      <p className="px-1 text-muted-foreground">
        Para confirmar que eres tú, escribe tu contraseña.
      </p>
      <AuthForm
        action={deleteAccount}
        submitLabel="Borrar mi cuenta y mis datos"
        pendingLabel="Borrando…"
        destructive
        fields={[
          {
            name: "password",
            label: "Contraseña",
            type: "password",
            autoComplete: "current-password",
          },
        ]}
      />
    </Screen>
  );
}
