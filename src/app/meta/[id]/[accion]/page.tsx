import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { ItemHeader, Screen, ScreenFallback } from "@/components/onboarding/screen";
import { PocketMoveForm } from "@/components/pockets/pocket-forms";
import { addDays, formatIsoDate, todayInTimeZone } from "@/lib/dates";
import { openGoal } from "@/lib/goals/data";
import { GOALS_PATH } from "@/lib/goals/paths";
import { goalStatus } from "@/lib/goals/schedule";
import { getCurrentPeriod } from "@/lib/pay-periods/data";
import { getPeriodSpending } from "@/lib/pay-periods/spending-data";

import { moveGoalMoney } from "../../actions";

export const metadata: Metadata = { title: "Meta" };

type Props = Pick<PageProps<"/meta/[id]/[accion]">, "params">;

/** Aportar a una meta o sacar plata de ella. */
export default function GoalMovePage({ params }: Props) {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <GoalMove params={params} />
    </Suspense>
  );
}

async function GoalMove({ params }: Props) {
  const { accion } = await params;
  if (accion !== "aportar" && accion !== "sacar") notFound();
  const into = accion === "aportar";
  const { user, db, goal } = await openGoal(params);
  const today = todayInTimeZone(user.timeZone);

  // Al aportar se propone lo de esta quincena; al sacar, nada.
  const period = into ? await getCurrentPeriod(db) : null;
  const spending = period
    ? await getPeriodSpending(db, user, period.id, formatIsoDate(today))
    : null;
  const status = goalStatus(goal, today, user.payDays, spending?.range ?? null);

  return (
    <Screen>
      <ItemHeader backHref={GOALS_PATH} title={into ? "Aportar" : "Sacar"} />
      <PocketMoveForm
        action={moveGoalMoney.bind(null, goal.id, into)}
        today={today}
        // Hasta dos meses atrás, por si se registra tarde.
        minDate={addDays(today, -62)}
        pocketName={goal.name}
        initial={{
          amount: into && status.reserve > 0 ? status.reserve : undefined,
          date: formatIsoDate(today),
        }}
        into={into}
        goal
        source="account"
      />
    </Screen>
  );
}
