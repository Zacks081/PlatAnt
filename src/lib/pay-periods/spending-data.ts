import "server-only";

import type { Db } from "@/lib/movements/data";
import { periodSpending, spendingInputsSchema } from "@/lib/pay-periods/spending";

/** Las cifras de una quincena, o null si no existe o es de otra persona. */
export async function getPeriodSpending(db: Db, periodId: string, today: string) {
  const { data, error } = await db.rpc("period_spending_inputs", {
    p_period: periodId,
    p_today: today,
  });
  if (error) throw new Error("No se pudieron cargar las cifras de la quincena.");
  return data === null ? null : periodSpending(spendingInputsSchema.parse(data));
}
