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
import { instanceFromRow, type PayInstance } from "@/lib/pay-periods/schedule";
import {
  firstPeriodReserve,
  periodSpending,
  spendingInputsSchema,
} from "@/lib/pay-periods/spending";

/**
 * Las cifras de una quincena, o null si no existe o es de otra persona. Lo que hay que separar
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
  const [inputs, period, first, cardData, debtsData, goalsData] = await Promise.all([
    db.rpc("period_spending_inputs", { p_period: periodId, p_today: today }),
    db.from("pay_periods").select("pay_month, pay_slot").eq("id", periodId).maybeSingle(),
    db.from("pay_periods").select("id").order("pay_month").order("pay_slot").limit(1).maybeSingle(),
    card === undefined ? getCardData(db, user.timeZone) : card,
    debts ?? getDebtsData(db, user.timeZone),
    goals ?? getGoalsData(db, user.timeZone),
  ]);
  if (inputs.error || period.error || first.error)
    throw new Error("No se pudieron cargar las cifras de la quincena.");
  if (inputs.data === null || !period.data) return null;

  return spendingFrom(user, {
    inputs: inputs.data,
    pay: instanceFromRow(period.data),
    isFirst: first.data?.id === periodId,
    card: cardData,
    debts: debtsData,
    goals: goalsData,
  });
}

/**
 * Las cifras de una quincena a partir de lo que entrega la base de datos. En la primera quincena,
 * para la tarjeta y cada deuda manda lo que la persona dijo tener separado al configurar la app;
 * desde la siguiente, la app separa sola.
 */
export function spendingFrom(
  user: Pick<CurrentUser, "payDays">,
  data: {
    inputs: unknown;
    pay: PayInstance;
    isFirst: boolean;
    card: CardData | null;
    debts: DebtData[];
    goals: GoalData[];
  },
) {
  const input = spendingInputsSchema.parse(data.inputs);
  const date = (iso: string) => parseIsoDate(iso) as CalendarDate;
  const range = {
    pay: data.pay,
    startsOn: date(input.startsOn),
    nextPayOn: date(input.nextStart ?? input.expectedEndOn),
  };
  const asOf = date(input.asOf);
  const declared = (separated: number | null): separated is number =>
    data.isFirst && separated !== null;

  const card = data.card;
  const cardTotal = !card
    ? 0
    : declared(card.openingSeparated)
      ? Math.min(
          firstPeriodReserve(card.openingSeparated, card.payments, range.startsOn),
          card.debt,
        )
      : cardReserve({
          pending: cardStatus(card, asOf).pending,
          debt: card.debt,
          split: card.split,
          payDays: user.payDays,
          period: range,
        });
  const debtsTotal = data.debts.reduce(
    (total, debt) =>
      total +
      (declared(debt.openingSeparated)
        ? Math.min(
            firstPeriodReserve(debt.openingSeparated, debt.payments, range.startsOn),
            Math.max(0, debt.balance),
          )
        : debtsReserve([debt], asOf, user.payDays, range)),
    0,
  );
  return {
    ...periodSpending(
      input,
      cardTotal,
      debtsTotal,
      goalsReserve(data.goals, asOf, user.payDays, range),
    ),
    range,
  };
}
