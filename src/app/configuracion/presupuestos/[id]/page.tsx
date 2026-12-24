import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { BudgetForm } from "@/components/onboarding/forms";
import { DeleteButton, ItemHeader, Screen, ScreenFallback } from "@/components/onboarding/screen";
import { getBudgetCategories, openStep } from "@/lib/onboarding/data";
import { stepPath } from "@/lib/onboarding/steps";
import { QUINCENA_PATH } from "@/lib/pay-periods/summary";

import { deleteBudget, saveBudget } from "../../actions";

export const metadata: Metadata = { title: "Presupuesto" };

type Props = Pick<PageProps<"/configuracion/presupuestos/[id]">, "params">;

export default function BudgetPage({ params }: Props) {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <Budget params={params} />
    </Suspense>
  );
}

async function Budget({ params }: Props) {
  const { id } = await params;
  const { user, db } = await openStep(7);
  if (user.onboardingCompleted) redirect(QUINCENA_PATH);

  const categories = await getBudgetCategories(db);
  const current = categories.find((category) => category.id === id && category.opening_budget);
  if (id !== "nuevo" && !current) redirect(stepPath(7));

  return (
    <Screen>
      <ItemHeader
        backHref={stepPath(7)}
        title={current ? "Presupuesto" : "Nuevo presupuesto"}
        action={current && <DeleteButton action={deleteBudget.bind(null, current.id)} />}
      />
      <BudgetForm
        key={current?.id ?? "nuevo"}
        action={saveBudget.bind(null, current?.id ?? null)}
        // Solo las que no tienen presupuesto, más la que se está editando.
        categories={categories.filter(
          (category) => category.opening_budget === null || category.id === current?.id,
        )}
        initial={current && { categoryId: current.id, amount: current.opening_budget! }}
        period={user.payFrequency === "monthly" ? "al mes" : "por quincena"}
      />
    </Screen>
  );
}
