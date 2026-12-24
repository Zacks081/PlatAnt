import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { BalancesForm } from "@/components/onboarding/forms";
import { Screen, ScreenFallback, ScreenTitle, StepHeader } from "@/components/onboarding/screen";
import { getOpeningBalances, openStep } from "@/lib/onboarding/data";
import { SETTINGS_PATH, submitLabel } from "@/lib/onboarding/steps";

import { saveBalances } from "../actions";

export const metadata: Metadata = { title: "Tu plata hoy" };

export default function BalancesPage() {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <Balances />
    </Suspense>
  );
}

async function Balances() {
  const { user, db } = await openStep(2);
  // Después de la configuración, la plata se corrige con el cuadre de saldo.
  if (user.onboardingCompleted) redirect(SETTINGS_PATH);
  const balances = await getOpeningBalances(db);
  const account = balances.account;

  return (
    <Screen>
      <StepHeader step={2} user={user} />
      <ScreenTitle
        title="¿Cuánto tienes hoy?"
        description="Lo que dice la app de tu banco y lo que tengas en la billetera."
      />
      <p className="rounded-[24px] border border-estado-regular-borde bg-estado-regular-fondo px-5 py-4 text-sm text-estado-regular-texto">
        Pon aquí solo lo que tengas disponible, no incluyas el dinero separado en obligaciones,
        deudas o ahorros.
      </p>
      <BalancesForm
        key={`${account}-${balances.cash}`}
        action={saveBalances}
        submitLabel={submitLabel(user)}
        initial={{ account, cash: balances.cash }}
      />
    </Screen>
  );
}
