import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { FixedExpenseForm } from "@/components/onboarding/forms";
import { DeleteButton, ItemHeader, Screen, ScreenFallback } from "@/components/onboarding/screen";
import { getCard, getFixedExpenses, getSeparated, openStep } from "@/lib/onboarding/data";
import { todayInTimeZone } from "@/lib/dates";
import { stepPath } from "@/lib/onboarding/steps";

import { deleteFixedExpense, saveFixedExpense } from "../../actions";

export const metadata: Metadata = { title: "Gasto fijo" };

type Props = Pick<PageProps<"/configuracion/gastos-fijos/[id]">, "params">;

export default function FixedExpensePage({ params }: Props) {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <FixedExpense params={params} />
    </Suspense>
  );
}

async function FixedExpense({ params }: Props) {
  const { id } = await params;
  const { user, db } = await openStep(3);
  const [expenses, card, separated] = await Promise.all([
    getFixedExpenses(db),
    getCard(db),
    getSeparated(db),
  ]);

  const isNew = id === "nuevo";
  const expense = expenses.find((candidate) => candidate.id === id);
  if (!isNew && !expense) redirect(stepPath(3));

  return (
    <Screen>
      <ItemHeader
        backHref={stepPath(3)}
        title={expense ? "Gasto fijo" : "Nuevo gasto fijo"}
        action={expense && <DeleteButton action={deleteFixedExpense.bind(null, expense.id)} />}
      />
      <FixedExpenseForm
        key={expense?.id ?? "nuevo"}
        action={saveFixedExpense.bind(null, expense?.id ?? null)}
        askSplit={user.payFrequency === "biweekly"}
        // En la configuración la tarjeta se registra después: ya se puede elegir.
        hasCard={card !== null || !user.onboardingCompleted}
        initial={
          expense && {
            amount: expense.amount,
            name: expense.name,
            dueDay: expense.due_day,
            split: expense.split,
            paidWith: expense.card_from ? "credit_card" : "account",
            parts: expense.per_period ? "two" : "one",
          }
        }
        separated={
          user.onboardingCompleted ? undefined : (separated.fixed.get(expense?.id ?? "") ?? null)
        }
        today={todayInTimeZone(user.timeZone)}
      />
    </Screen>
  );
}
