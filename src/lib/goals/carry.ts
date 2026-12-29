import "server-only";

import type { CurrentUser } from "@/lib/auth/session";
import { parseIsoDate } from "@/lib/dates";
import { getBalances, getPockets, type Db } from "@/lib/movements/data";
import { getPeriodSpending } from "@/lib/pay-periods/spending-data";

import { getGoalsData } from "./data";
import { goalsCarry } from "./schedule";

type Saving = { pocketId: string; source: string; amount: number };

/**
 * Lo que la quincena que termina tenía separado para las metas y no se aportó, repartido según
 * dónde está la plata hoy: primero de la cuenta y el resto del efectivo.
 */
export async function pendingSavings(
  db: Db,
  user: CurrentUser,
  periodId: string,
  payDate: string,
): Promise<Saving[]> {
  const goals = await getGoalsData(db, user.timeZone);
  if (goals.length === 0) return [];
  const [spending, pockets, balances] = await Promise.all([
    getPeriodSpending(db, user, periodId, payDate, undefined, undefined, goals),
    getPockets(db),
    getBalances(db),
  ]);
  if (!spending) return [];
  const funds = (["account", "cash"] as const).map((kind) => ({
    pocketId: pockets.find((pocket) => pocket.kind === kind)?.id ?? "",
    left: Math.max(0, balances[kind]),
  }));
  const asOf = parseIsoDate(payDate)!;
  return goalsCarry(goals, asOf, user.payDays, spending.range, spending.available).flatMap(
    ({ goal, amount }) => {
      let missing = amount;
      return funds.flatMap((fund) => {
        const part = Math.min(missing, fund.left);
        missing -= part;
        fund.left -= part;
        return part > 0 ? [{ pocketId: goal.pocketId, source: fund.pocketId, amount: part }] : [];
      });
    },
  );
}

/**
 * Pasa ese ahorro a sus metas, con fecha de la quincena que termina. Va atado al pago nuevo como
 * plata de antes (`fixed_prior`): si se borra ese pago, el ahorro vuelve a como estaba.
 */
export async function moveSavings(
  db: Db,
  last: { started_on: string },
  periodId: string,
  savings: readonly Saving[],
): Promise<boolean> {
  const { error } = await db.from("movements").insert(
    savings.map((row) => ({
      kind: "transfer" as const,
      origin: "set_aside" as const,
      amount: row.amount,
      occurred_on: last.started_on,
      pocket_id: row.source,
      to_pocket_id: row.pocketId,
      pay_period_id: periodId,
      fixed_prior: true,
    })),
  );
  return !error;
}
