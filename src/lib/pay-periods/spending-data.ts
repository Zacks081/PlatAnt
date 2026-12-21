import "server-only";

import type { CurrentUser } from "@/lib/auth/session";
import { getCardData, type CardData } from "@/lib/credit-card/data";
import { cardReserve, cardStatus } from "@/lib/credit-card/schedule";
import { parseIsoDate, type CalendarDate } from "@/lib/dates";
import { getDebtsData, type DebtData } from "@/lib/debts/data";
import { debtsReserve } from "@/lib/debts/schedule";
import { getGoalsData, type GoalData } from "@/lib/goals/data";
import { goalsReserve } from "@/lib/goals/schedule";
import type { Db } from "@/lib/movements/data";
import { instanceFromRow } from "@/lib/pay-periods/schedule";
import { periodSpending, spendingInputsSchema } from "@/lib/pay-periods/spending";

/**
 * Las cifras de una quincena, o null si no existe o es de otra persona. Lo que hay que apartar
 * para la tarjeta, las deudas y las metas se calcula aquí y cuenta como comprometido.
 */
export async function getPeriodSpending(
  db: Db,
  user: CurrentUser,
  periodId: string,
  today: string,
  card?: CardData | null,
  debts?: DebtData[],
  goals?: GoalData[],
) {
  const [inputs, period, cardData, debtsData, goalsData] = await Promise.all([
    db.rpc("period_spending_inputs", { p_period: periodId, p_today: today }),
    db.from("pay_periods").select("pay_month, pay_slot").eq("id", periodId).maybeSingle(),
    card === undefined ? getCardData(db, user.timeZone) : card,
    debts ?? getDebtsData(db, user.timeZone),
    goals ?? getGoalsData(db, user.timeZone),
  ]);
  if (inputs.error || period.error)
    throw new Error("No se pudieron cargar las cifras de la quincena.");
  if (inputs.data === null || !period.data) return null;

  const input = spendingInputsSchema.parse(inputs.data);
  const date = (iso: string) => parseIsoDate(iso) as CalendarDate;
  const range = {
    pay: instanceFromRow(period.data),
    startsOn: date(input.startsOn),
    nextPayOn: date(input.nextStart ?? input.expectedEndOn),
  };
  const reserve = cardData
    ? cardReserve({
        pending: cardStatus(cardData, date(input.asOf)).pending,
        debt: cardData.debt,
        split: cardData.split,
        payDays: user.payDays,
        period: range,
      })
    : 0;
  const asOf = date(input.asOf);
  return {
    ...periodSpending(
      input,
      reserve,
      debtsReserve(debtsData, asOf, user.payDays, range),
      goalsReserve(goalsData, asOf, user.payDays, range),
    ),
    range,
  };
}
