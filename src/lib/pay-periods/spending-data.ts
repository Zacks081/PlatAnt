import "server-only";

import type { CurrentUser } from "@/lib/auth/session";
import { getCardData, type CardData } from "@/lib/credit-card/data";
import { cardReserve, cardStatus } from "@/lib/credit-card/schedule";
import { parseIsoDate, type CalendarDate } from "@/lib/dates";
import type { Db } from "@/lib/movements/data";
import { instanceFromRow } from "@/lib/pay-periods/schedule";
import { periodSpending, spendingInputsSchema } from "@/lib/pay-periods/spending";

/**
 * Las cifras de una quincena, o null si no existe o es de otra persona. Lo que hay que apartar
 * para la tarjeta se calcula aquí y cuenta como comprometido.
 */
export async function getPeriodSpending(
  db: Db,
  user: CurrentUser,
  periodId: string,
  today: string,
  card?: CardData | null,
) {
  const [inputs, period, cardData] = await Promise.all([
    db.rpc("period_spending_inputs", { p_period: periodId, p_today: today }),
    db.from("pay_periods").select("pay_month, pay_slot").eq("id", periodId).maybeSingle(),
    card === undefined ? getCardData(db, user.timeZone) : card,
  ]);
  if (inputs.error || period.error)
    throw new Error("No se pudieron cargar las cifras de la quincena.");
  if (inputs.data === null || !period.data) return null;

  const input = spendingInputsSchema.parse(inputs.data);
  const date = (iso: string) => parseIsoDate(iso) as CalendarDate;
  const reserve = cardData
    ? cardReserve({
        pending: cardStatus(cardData, date(input.asOf)).pending,
        debt: cardData.debt,
        split: cardData.split,
        payDays: user.payDays,
        period: {
          pay: instanceFromRow(period.data),
          startsOn: date(input.startsOn),
          nextPayOn: date(input.nextStart ?? input.expectedEndOn),
        },
      })
    : 0;
  return periodSpending(input, reserve);
}
