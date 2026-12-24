import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { ListFooter } from "@/components/onboarding/list-footer";
import {
  AddLink,
  ItemList,
  Screen,
  ScreenFallback,
  ScreenTitle,
  StepHeader,
  TotalLine,
} from "@/components/onboarding/screen";
import { formatMoney } from "@/lib/money";
import { getBudgetCategories, getBudgetRoom, openStep } from "@/lib/onboarding/data";
import { stepPath } from "@/lib/onboarding/steps";
import { QUINCENA_PATH } from "@/lib/pay-periods/summary";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Presupuestos" };

export default function BudgetsPage() {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <Budgets />
    </Suspense>
  );
}

async function Budgets() {
  const { user, db } = await openStep(7);
  // Después de la configuración, los presupuestos se cambian en la quincena.
  if (user.onboardingCompleted) redirect(QUINCENA_PATH);

  const [categories, room] = await Promise.all([getBudgetCategories(db), getBudgetRoom(db, user)]);
  const budgets = categories.filter((category) => category.opening_budget !== null);
  const total = budgets.reduce((sum, category) => sum + category.opening_budget!, 0);
  const money = (amount: number) => formatMoney(amount, { currency: user.currency });
  const biweekly = user.payFrequency === "biweekly";
  const unit = biweekly ? "por quincena" : "al mes";

  // Lo que queda para presupuestar en un mes normal, y si los presupuestos caben ahí.
  let roomText = "";
  if (room && room.monthly <= 0) {
    roomText =
      "Lo que te entra al mes se va en gastos fijos, deudas y ahorro: no te queda para presupuestar.";
  } else if (room) {
    const left = room.perPeriod - total;
    roomText = `Después de gastos fijos, deudas y ahorro te quedan unos ${money(room.monthly)} al mes para presupuestar${biweekly ? ` (${money(room.perPeriod)} por quincena)` : ""}. ${
      left < 0
        ? `Tus presupuestos se pasan por ${money(-left)} ${unit}.`
        : left === 0
          ? "Ya los repartiste todos."
          : `Te quedan ${money(left)} ${unit} sin presupuesto.`
    }`;
  }
  const isShort = room !== null && (room.monthly <= 0 || total > room.perPeriod);

  return (
    <Screen>
      <StepHeader step={7} user={user} />
      <ScreenTitle
        title="¿Le pones presupuesto a algo?"
        description={`Lo máximo que quieres gastar en una categoría ${unit}. Es opcional.`}
      />
      <ItemList
        items={budgets.map((category) => ({
          href: `${stepPath(7)}/${category.id}`,
          name: category.name,
          amount: money(category.opening_budget!),
        }))}
      />
      <AddLink href={`${stepPath(7)}/nuevo`}>Agregar presupuesto</AddLink>
      {total > 0 && <TotalLine label="Tus presupuestos suman" amount={money(total)} />}
      {roomText && (
        <p
          className={cn(
            "rounded-[24px] border px-5 py-4 text-sm",
            isShort
              ? "border-estado-regular-borde bg-estado-regular-fondo text-estado-regular-texto"
              : "border-estado-bueno-borde bg-estado-bueno-fondo text-estado-bueno-texto",
          )}
        >
          {roomText}
        </p>
      )}
      <ListFooter step={7} user={user} />
    </Screen>
  );
}
