import type { Metadata } from "next";
import { Suspense } from "react";

import { ItemHeader, Screen, ScreenFallback } from "@/components/onboarding/screen";
import { ReconcileForm } from "@/components/pockets/reconcile-form";
import { debtPath } from "@/lib/debts/paths";
import { openDebt } from "@/lib/debts/page-data";

import { reconcileDebt } from "../../../movimientos/actions";

export const metadata: Metadata = { title: "Cuadrar la deuda" };

/** Cuadre de una deuda: lo que dice quien presta corrige lo que calcula la app. */
export default function DebtReconcilePage({ params }: PageProps<"/deuda/[id]/cuadrar">) {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <DebtReconcile params={params} />
    </Suspense>
  );
}

async function DebtReconcile({ params }: Pick<PageProps<"/deuda/[id]/cuadrar">, "params">) {
  const { user, debt } = await openDebt(params);
  return (
    <Screen>
      <ItemHeader backHref={debtPath(debt.id)} title={`Cuadrar ${debt.name}`} />
      <ReconcileForm
        action={reconcileDebt.bind(null, debt.id)}
        expected={-debt.balance}
        currency={user.currency}
        card
      />
    </Screen>
  );
}
