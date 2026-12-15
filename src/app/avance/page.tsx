import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { AdvanceForm } from "@/components/credit-card/advance-form";
import { ItemHeader, Screen, ScreenFallback } from "@/components/onboarding/screen";
import { ADVANCE_POCKETS, DEBTS_PATH } from "@/lib/credit-card/paths";
import { openApp } from "@/lib/movements/data";
import { movementFormData } from "@/lib/movements/form-data";
import { safeReturnPath } from "@/lib/movements/validation";
import { stepPath } from "@/lib/onboarding/steps";

import { saveAdvance } from "../movimientos/actions";

export const metadata: Metadata = { title: "Avance" };

type Props = Pick<PageProps<"/avance">, "searchParams">;

export default function AdvancePage({ searchParams }: Props) {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <Advance searchParams={searchParams} />
    </Suspense>
  );
}

async function Advance({ searchParams }: Props) {
  const back = safeReturnPath([(await searchParams).volver].flat()[0] ?? DEBTS_PATH);
  const { user, db } = await openApp();
  const form = await movementFormData(db, user, "expense");
  if (!form.cardRate) redirect(stepPath(4));

  return (
    <Screen>
      <ItemHeader backHref={back} title="Avance" />
      <AdvanceForm
        action={saveAdvance.bind(null, null, back)}
        pockets={ADVANCE_POCKETS}
        editing={false}
        rate={form.cardRate}
        currency={user.currency}
        today={form.today}
        minDate={form.minDate}
        initial={{ pocket: "account", installments: 1, date: form.todayIso }}
        autoFocus
      />
    </Screen>
  );
}
