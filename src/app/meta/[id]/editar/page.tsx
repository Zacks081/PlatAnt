import type { Metadata } from "next";
import { Suspense } from "react";

import { ConfirmDelete } from "@/components/movements/confirm-delete";
import { GoalForm } from "@/components/onboarding/forms";
import { ItemHeader, Screen, ScreenFallback } from "@/components/onboarding/screen";
import { formatIsoDate, todayInTimeZone } from "@/lib/dates";
import { openGoal } from "@/lib/goals/data";
import { GOALS_PATH } from "@/lib/goals/paths";

import { deleteGoal, saveGoal } from "../../../configuracion/actions";

export const metadata: Metadata = { title: "Editar meta" };

export default function EditGoalPage({ params }: PageProps<"/meta/[id]/editar">) {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <EditGoal params={params} />
    </Suspense>
  );
}

async function EditGoal({ params }: Pick<PageProps<"/meta/[id]/editar">, "params">) {
  const { user, goal } = await openGoal(params);
  return (
    <Screen>
      <ItemHeader
        backHref={GOALS_PATH}
        title="Editar meta"
        action={
          <ConfirmDelete
            action={deleteGoal.bind(null, goal.id, GOALS_PATH)}
            title="¿Borrar esta meta?"
            description={
              goal.saved > 0
                ? "Lo que ahorraste en ella vuelve a la cuenta o al efectivo, libre para gastar. No se puede deshacer."
                : "La app ya no va a separar plata para esta meta. No se puede deshacer."
            }
          />
        }
      />
      <GoalForm
        action={saveGoal.bind(null, goal.id, GOALS_PATH)}
        today={todayInTimeZone(user.timeZone)}
        payFrequency={user.payFrequency}
        initial={{
          targetAmount: goal.target,
          name: goal.name,
          targetDate: goal.targetDate && formatIsoDate(goal.targetDate),
          contribution: goal.contribution,
          split: goal.split,
        }}
      />
    </Screen>
  );
}
