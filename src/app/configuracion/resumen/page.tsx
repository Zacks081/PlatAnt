import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { FieldCard } from "@/components/forms/fields";
import { SeparatedRow } from "@/components/onboarding/forms";
import { ItemHeader, Note, Screen, ScreenFallback } from "@/components/onboarding/screen";
import { SPENDING_STATE } from "@/components/pay-periods/spending-cards";
import { Button } from "@/components/ui/button";
import { daysBetween, todayInTimeZone } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { shortDate } from "@/lib/onboarding/labels";
import { cn } from "@/lib/utils";
import {
  getFirstPeriodPreview,
  getFixedExpenses,
  getOpeningBalances,
  getSeparated,
  openStep,
} from "@/lib/onboarding/data";
import { currentPath, LAST_STEP, SETTINGS_PATH, stepPath } from "@/lib/onboarding/steps";

import { finishOnboarding, saveSeparated } from "../actions";

export const metadata: Metadata = { title: "Resumen" };

export default function SummaryPage() {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <Summary />
    </Suspense>
  );
}

async function Summary() {
  const { user, db } = await openStep(LAST_STEP);
  if (user.onboardingCompleted) redirect(SETTINGS_PATH);
  if (user.onboardingStep < LAST_STEP) redirect(currentPath(user));

  const [preview, balances, separated, fixedExpenses] = await Promise.all([
    getFirstPeriodPreview(db, user),
    getOpeningBalances(db),
    getSeparated(db),
    getFixedExpenses(db),
  ]);
  // Sin el último pago no hay quincena que abrir.
  if (!preview) redirect(stepPath(1));

  const { spending, card, debts, goals } = preview;
  const money = (amount: number) => formatMoney(amount, { currency: user.currency });
  const today = todayInTimeZone(user.timeZone);
  const days = daysBetween(today, spending.range.nextPayOn);
  const state = SPENDING_STATE[spending.status];

  const rows = [
    ...fixedExpenses.map((expense) => ({
      kind: "fixed" as const,
      id: expense.id,
      label: expense.name,
      amount: separated.fixed.get(expense.id) ?? 0,
    })),
    ...(card
      ? [{ kind: "card" as const, id: "", label: "Tarjeta", amount: card.openingSeparated ?? 0 }]
      : []),
    ...debts.map((debt) => ({
      kind: "debt" as const,
      id: debt.id,
      label: debt.name,
      amount: debt.openingSeparated ?? 0,
    })),
    ...goals.map((goal) => ({
      kind: "goal" as const,
      id: goal.id,
      label: goal.name,
      amount: separated.goals.get(goal.id) ?? 0,
    })),
  ];
  // Todo lo que tiene: lo disponible en la cuenta y el efectivo, más lo separado.
  const unseparated = balances.account + balances.cash;
  const total = unseparated + rows.reduce((sum, row) => sum + row.amount, 0);
  // Lo que la app todavía separa esta quincena, de lo que no estaba separado.
  const pending = Math.max(0, unseparated - Math.max(0, spending.available));

  return (
    <Screen>
      <ItemHeader
        backHref={stepPath(LAST_STEP)}
        backLabel="Volver al paso anterior"
        title="Así quedó tu plata"
      />

      <section
        className={cn("flex flex-col gap-0.5 rounded-[28px] border px-5 py-[18px]", state.card)}
      >
        <p className={state.text}>Hoy puedes gastar</p>
        <p className="font-display text-[46px] leading-[1.05] font-bold tracking-[-0.03em] tabular-nums">
          {money(spending.daily ?? 0)}
        </p>
        <p className={cn("mt-1.5 text-sm", state.text)}>
          {days <= 0
            ? "Te pagan hoy."
            : `Cada día hasta tu próximo pago, el ${shortDate(spending.range.nextPayOn)} (${days} ${days === 1 ? "día" : "días"}).`}
        </p>
      </section>

      <section className="flex flex-col gap-2.5">
        <h2 className="px-1 font-display text-lg font-semibold">
          Tus {money(total)} se reparten así
        </h2>
        <FieldCard>
          {rows.map((row) => (
            <SeparatedRow
              key={`${row.kind}-${row.id}-${row.amount}`}
              action={saveSeparated}
              kind={row.kind}
              id={row.id}
              label={row.label}
              amount={row.amount}
            />
          ))}
          <p className="flex min-h-14 items-center justify-between gap-3">
            <span className="text-muted-foreground">Sin separar</span>
            <span className="font-bold text-libre tabular-nums">{money(unseparated)}</span>
          </p>
        </FieldCard>
        <Note>
          {rows.length > 0 &&
            "Toca un valor para ajustarlo; lo que queda sin separar se recalcula solo. "}
          {pending > 0
            ? `De esos ${money(unseparated)} aún faltan ${money(pending)} por separar esta quincena, así que te quedan ${money(Math.max(0, spending.available))} libres.`
            : `Te quedan ${money(Math.max(0, spending.available))} libres hasta tu próximo pago.`}
        </Note>
      </section>

      <form action={finishOnboarding} className="mt-auto pt-4">
        <Button type="submit" size="lg" className="w-full">
          Empezar
        </Button>
      </form>
    </Screen>
  );
}
