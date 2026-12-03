import "server-only";

import type { Db } from "@/lib/movements/data";
import { periodSpending, spendingInputsSchema } from "@/lib/pay-periods/spending";

/** undefined indica una migración pendiente. null indica un período inexistente o ajeno. */
export async function getPeriodSpending(db: Db, periodId: string, today: string) {
  const { data, error } = await db.rpc("period_spending_inputs", {
    p_period: periodId,
    p_today: today,
  });
  if (error?.code === "PGRST202") return undefined;
  if (error) throw new Error("No se pudieron cargar las cifras de la quincena.");
  return data === null ? null : periodSpending(spendingInputsSchema.parse(data));
}
