import type { Metadata } from "next";
import { Suspense } from "react";

import { CardPaymentForm } from "@/components/credit-card/payment-form";
import { ItemHeader, Screen, ScreenFallback } from "@/components/onboarding/screen";
import { ADVANCE_POCKETS } from "@/lib/credit-card/paths";
import { cardSetAside } from "@/lib/credit-card/schedule";
import { addDays, formatIsoDate, todayInTimeZone } from "@/lib/dates";
import { debtPath } from "@/lib/debts/paths";
import { openDebt } from "@/lib/debts/page-data";
import { debtStatus } from "@/lib/debts/schedule";
import { getCurrentPeriod } from "@/lib/pay-periods/data";
import { getPeriodSpending } from "@/lib/pay-periods/spending-data";

import { saveDebtPayment } from "../../../movimientos/actions";

export const metadata: Metadata = { title: "Pagar la deuda" };

/** Pagar una deuda: la cuota del mes, toda la deuda o lo que se haya pagado de verdad. */
export default function DebtPaymentPage({ params }: PageProps<"/deuda/[id]/pagar">) {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <DebtPayment params={params} />
    </Suspense>
  );
}

async function DebtPayment({ params }: Pick<PageProps<"/deuda/[id]/pagar">, "params">) {
  const { user, db, debt } = await openDebt(params);
  const today = todayInTimeZone(user.timeZone);
  const { bill, payoff } = debtStatus(debt, today);
  const month = bill?.amount ?? 0;
  const period = month > 0 ? await getCurrentPeriod(db) : null;
  const spending = period
    ? await getPeriodSpending(db, user, period.id, formatIsoDate(today))
    : null;
  const back = debtPath(debt.id);

  return (
    <Screen>
      <ItemHeader backHref={back} title={`Pagar ${debt.name}`} />
      <CardPaymentForm
        action={saveDebtPayment.bind(null, debt.id, null, back)}
        pockets={ADVANCE_POCKETS}
        shortcuts={{ month, all: payoff, billPaid: bill?.paid ?? false }}
        setAside={
          spending
            ? cardSetAside({ card: spending.debts, available: spending.available }, month).ready
            : false
        }
        currency={user.currency}
        today={today}
        minDate={addDays(today, -62)}
        initial={{ amount: month || undefined, pocket: "account", date: formatIsoDate(today) }}
        autoFocus={false}
        label="Pago de deuda"
      />
    </Screen>
  );
}
