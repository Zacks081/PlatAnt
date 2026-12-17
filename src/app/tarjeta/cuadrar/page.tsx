import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { ItemHeader, Screen, ScreenFallback } from "@/components/onboarding/screen";
import { ReconcileForm } from "@/components/pockets/reconcile-form";
import { getCardData } from "@/lib/credit-card/data";
import { DEBTS_PATH } from "@/lib/credit-card/paths";
import { openApp } from "@/lib/movements/data";
import { stepPath } from "@/lib/onboarding/steps";

import { reconcileCard } from "../../movimientos/actions";

export const metadata: Metadata = { title: "Cuadrar la tarjeta" };

/** Cuadre de la tarjeta: la deuda que dice el banco corrige la que calcula la app. */
export default function CardReconcilePage() {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <CardReconcile />
    </Suspense>
  );
}

async function CardReconcile() {
  const { user, db } = await openApp();
  const card = await getCardData(db, user.timeZone);
  if (!card) redirect(stepPath(4));

  return (
    <Screen>
      <ItemHeader backHref={DEBTS_PATH} title="Cuadrar la tarjeta" />
      <ReconcileForm action={reconcileCard} expected={-card.debt} currency={user.currency} card />
    </Screen>
  );
}
