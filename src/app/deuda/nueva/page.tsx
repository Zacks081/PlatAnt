import type { Metadata } from "next";
import { Suspense } from "react";

import { DebtForm } from "@/components/onboarding/forms";
import { ItemHeader, Screen, ScreenFallback } from "@/components/onboarding/screen";
import { DEBTS_PATH } from "@/lib/credit-card/paths";
import { todayInTimeZone } from "@/lib/dates";
import { openApp } from "@/lib/movements/data";

import { saveDebt } from "../../configuracion/actions";

export const metadata: Metadata = { title: "Nueva deuda" };

/** Una deuda nueva que no pasa por la tarjeta: un crédito, un préstamo, plata que se debe. */
export default function NewDebtPage() {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <NewDebt />
    </Suspense>
  );
}

async function NewDebt() {
  const { user } = await openApp();
  return (
    <Screen>
      <ItemHeader backHref={DEBTS_PATH} title="Nueva deuda" />
      <DebtForm
        action={saveDebt.bind(null, null, DEBTS_PATH)}
        today={todayInTimeZone(user.timeZone)}
        askSplit={user.payFrequency === "biweekly"}
      />
    </Screen>
  );
}
