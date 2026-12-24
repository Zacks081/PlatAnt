import "server-only";

import { syncPaymentInterest } from "@/lib/credit-card/data";
import type { CardPayment } from "@/lib/credit-card/schedule";
import { parseIsoDate, todayInTimeZone, type CalendarDate } from "@/lib/dates";
import type { Db } from "@/lib/movements/data";

import { debtDuesPaid, type Debt } from "./schedule";

export type DebtData = Debt & {
  pocketId: string;
  paymentType: "single" | "monthly";
  /** Ya se terminó de pagar (saldo en cero). */
  closed: boolean;
  /** Lo que tenía separado para la cuota al configurar la app; null si no lo dijo. */
  openingSeparated: number | null;
};

const DEBT_FIELDS =
  "id, name, original_amount, installment_amount, payment_day, installments_remaining, payment_type, due_date, split, monthly_rate, created_at, closed_at, opening_separated, pockets!pockets_debt_fkey(id)";

/**
 * Las deudas con sus pagos y lo que se debe hoy en cada una, de la más antigua a la más nueva.
 * Con `id`, solo esa (o ninguna, si no existe o es de otra persona).
 */
export async function getDebtsData(db: Db, timeZone: string, id?: string): Promise<DebtData[]> {
  let query = db.from("debts").select(DEBT_FIELDS).order("created_at");
  if (id) query = query.eq("id", id);
  const [debts, balances] = await Promise.all([query, db.rpc("pocket_balances")]);
  if (debts.error || balances.error) throw new Error("No se pudieron cargar las deudas.");

  const pocketOf = new Map(debts.data.map((debt) => [debt.id, debt.pockets[0]?.id ?? ""]));
  const pocketIds = [...pocketOf.values()].filter(Boolean);
  const payments = pocketIds.length
    ? await db
        .from("movements")
        .select("id, amount, occurred_on, to_pocket_id")
        .eq("kind", "transfer")
        .in("to_pocket_id", pocketIds)
        .order("occurred_on")
        .order("created_at")
    : { data: [], error: null };
  if (payments.error) throw new Error("No se pudieron cargar los pagos de las deudas.");

  const dateOf = (iso: string) => parseIsoDate(iso) as CalendarDate;
  return debts.data.map((debt) => {
    const pocketId = pocketOf.get(debt.id) ?? "";
    const balance = balances.data.find((row) => row.pocket_id === pocketId)?.balance ?? 0;
    return {
      id: debt.id,
      name: debt.name,
      pocketId,
      paymentType: debt.payment_type,
      principal: debt.original_amount,
      installment: debt.installment_amount,
      installmentsCount: debt.installments_remaining,
      paymentDay: debt.payment_day,
      dueDate: debt.due_date ? dateOf(debt.due_date) : null,
      monthlyRate: debt.monthly_rate === null ? null : Number(debt.monthly_rate),
      startsOn: todayInTimeZone(timeZone, new Date(debt.created_at)),
      split: debt.split,
      payments: payments.data
        .filter((payment) => payment.to_pocket_id === pocketId)
        .map((payment): CardPayment => ({
          id: payment.id,
          amount: payment.amount,
          paidOn: dateOf(payment.occurred_on),
        })),
      balance: -Number(balance),
      closed: debt.closed_at !== null,
      openingSeparated: debt.opening_separated,
    };
  });
}

/**
 * Pone al día las deudas antes de leer saldos: anota en cada una los intereses que cubrió cada
 * pago (así la deuda baja solo por el capital) y marca como pagadas las que quedaron en cero
 * (dejan de apartarse y salen de la configuración). Si un pago se borra, se reabren.
 */
export async function settleDebts(db: Db, timeZone: string) {
  const debts = await getDebtsData(db, timeZone);
  for (const debt of debts) {
    await syncPaymentInterest(db, {
      pocketId: debt.pocketId,
      payments: debt.payments,
      interest: debtDuesPaid(debt).interest,
      name: `Intereses de ${debt.name}`,
    });
  }
  // Los intereses cambian los saldos: se vuelven a leer para saber cuáles quedaron en cero.
  const settled = debts.some((debt) => debt.payments.length > 0)
    ? await getDebtsData(db, timeZone)
    : debts;
  for (const debt of settled) {
    const done = debt.balance <= 0;
    if (done === debt.closed) continue;
    const { error } = await db
      .from("debts")
      .update({ closed_at: done ? new Date().toISOString() : null })
      .eq("id", debt.id);
    if (error) throw new Error("No se pudo actualizar la deuda.");
  }
}
