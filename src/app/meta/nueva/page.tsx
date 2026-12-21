import type { Metadata } from "next";
import { Suspense } from "react";

import { GoalForm } from "@/components/onboarding/forms";
import { ItemHeader, Screen, ScreenFallback } from "@/components/onboarding/screen";
import { todayInTimeZone } from "@/lib/dates";
import { GOALS_PATH } from "@/lib/goals/paths";
import { openApp } from "@/lib/movements/data";

import { saveGoal } from "../../configuracion/actions";

export const metadata: Metadata = { title: "Nueva meta" };

export default function NewGoalPage() {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <NewGoal />
    </Suspense>
  );
}

async function NewGoal() {
  const { user } = await openApp();
  return (
    <Screen>
      <ItemHeader backHref={GOALS_PATH} title="Nueva meta" />
      <GoalForm
        action={saveGoal.bind(null, null, GOALS_PATH)}
        today={todayInTimeZone(user.timeZone)}
        payFrequency={user.payFrequency}
      />
    </Screen>
  );
}
