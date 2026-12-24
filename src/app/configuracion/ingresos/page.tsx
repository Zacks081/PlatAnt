import type { Metadata } from "next";
import { Suspense } from "react";

import { IncomeForm } from "@/components/onboarding/forms";
import { Screen, ScreenFallback, ScreenTitle, StepHeader } from "@/components/onboarding/screen";
import { formatIsoDate, todayInTimeZone } from "@/lib/dates";
import { getFirstPay, openStep } from "@/lib/onboarding/data";
import { submitLabel } from "@/lib/onboarding/steps";

import { saveIncome } from "../actions";

export const metadata: Metadata = { title: "Ingresos" };

export default function IncomePage() {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <Income />
    </Suspense>
  );
}

async function Income() {
  const { user, db } = await openStep(1);
  // El último pago solo se pregunta en la configuración inicial.
  const firstPay = user.onboardingCompleted ? null : await getFirstPay(db, user);

  return (
    <Screen>
      <StepHeader step={1} user={user} />
      <ScreenTitle
        title="¿Cuánto te entra?"
        description="Un promedio al mes está bien. Lo puedes cambiar después."
      />
      <IncomeForm
        key={`${user.monthlyIncome}-${user.payFrequency}-${user.payDays.join("-")}`}
        action={saveIncome}
        submitLabel={submitLabel(user)}
        initial={{
          monthlyIncome: user.monthlyIncome,
          payFrequency: user.payFrequency,
          payDays: user.payDays,
        }}
        firstPay={
          user.onboardingCompleted
            ? undefined
            : {
                on: firstPay ? formatIsoDate(firstPay.on) : "",
                amount: firstPay?.amount ?? null,
                today: todayInTimeZone(user.timeZone),
              }
        }
      />
    </Screen>
  );
}
