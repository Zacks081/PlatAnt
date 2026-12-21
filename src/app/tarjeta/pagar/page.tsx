import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { CardPaymentForm } from "@/components/credit-card/payment-form";
import { ItemHeader, Screen, ScreenFallback } from "@/components/onboarding/screen";
import { getCardData } from "@/lib/credit-card/data";
import { ADVANCE_POCKETS, DEBTS_PATH } from "@/lib/credit-card/paths";
import { cardSetAside, cardStatus } from "@/lib/credit-card/schedule";
import { addDays, formatIsoDate, todayInTimeZone } from "@/lib/dates";
import { openApp } from "@/lib/movements/data";
import { stepPath } from "@/lib/onboarding/steps";
import { getCurrentPeriod } from "@/lib/pay-periods/data";
import { getPeriodSpending } from "@/lib/pay-periods/spending-data";

import { saveCardPayment } from "../../movimientos/actions";

export const metadata: Metadata = { title: "Pagar la tarjeta" };

/** Pagar la tarjeta: la cuota del mes, toda la deuda o lo que se haya pagado de verdad. */
export default function CardPaymentPage() {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <CardPayment />
    </Suspense>
  );
}

async function CardPayment() {
  const { user, db } = await openApp();
  const today = todayInTimeZone(user.timeZone);
  const [card, period] = await Promise.all([getCardData(db, user.timeZone), getCurrentPeriod(db)]);
  if (!card) redirect(stepPath(4));

  const { bill, payoff } = cardStatus(card, today);
  const month = bill?.amount ?? 0;
  const spending =
    month > 0 && period
      ? await getPeriodSpending(db, user, period.id, formatIsoDate(today), card)
      : null;

  return (
    <Screen>
      <ItemHeader backHref={DEBTS_PATH} title="Pagar la tarjeta" />
      <CardPaymentForm
        action={saveCardPayment.bind(null, null, DEBTS_PATH)}
        pockets={ADVANCE_POCKETS}
        shortcuts={{ month, all: payoff, billPaid: bill?.paid ?? false }}
        setAside={spending ? cardSetAside(spending, month).ready : false}
        currency={user.currency}
        today={today}
        minDate={addDays(today, -62)}
        initial={{ amount: month || undefined, pocket: "account", date: formatIsoDate(today) }}
        autoFocus={false}
      />
    </Screen>
  );
}
