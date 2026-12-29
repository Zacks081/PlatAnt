import "server-only";

import type { CurrentUser } from "@/lib/auth/session";
import { getCardData } from "@/lib/credit-card/data";
import { DEBTS_PATH } from "@/lib/credit-card/paths";
import { cardSetAside, cardStatus } from "@/lib/credit-card/schedule";
import { formatIsoDate, parseIsoDate, type CalendarDate } from "@/lib/dates";
import { getDebtsData } from "@/lib/debts/data";
import { debtPath } from "@/lib/debts/paths";
import { debtStatus } from "@/lib/debts/schedule";
import type { Db } from "@/lib/movements/data";
import { getPayOverview } from "@/lib/pay-periods/data";
import { getPeriodSpending } from "@/lib/pay-periods/spending-data";
import { QUINCENA_PATH } from "@/lib/pay-periods/summary";
import { fixedPocketPath, pocketProgress } from "@/lib/pockets/fixed";
import { getFixedPockets } from "@/lib/pockets/fixed-data";

import {
  computeAlerts,
  DEFAULT_ALERT_SETTINGS,
  nextFixedDue,
  type AlertSettings,
  type Coverage,
  type PaymentInput,
} from "./alerts";

/** Las preferencias de alertas del usuario, o las de por defecto si nunca las cambió. */
export async function getAlertSettings(db: Db): Promise<AlertSettings> {
  const { data, error } = await db
    .from("alert_settings")
    .select("days_before, same_day, payday, budgets, cash_reminder")
    .maybeSingle();
  if (error) throw new Error(`No se pudieron cargar las alertas: ${error.message}`);
  if (!data) return DEFAULT_ALERT_SETTINGS;
  return {
    daysBefore: data.days_before,
    sameDay: data.same_day,
    payday: data.payday,
    budgets: data.budgets,
    cashReminder: data.cash_reminder,
  };
}

const coverageOf = (held: number, total: number): Coverage =>
  held >= total ? "full" : held > 0 ? "partial" : "none";

/** Las alertas de hoy del usuario, con lo que hay en la base de datos ahora. */
export async function getAlerts(db: Db, user: CurrentUser) {
  const [settings, pay, card, debts, fixedPockets, fixedExpenses] = await Promise.all([
    getAlertSettings(db),
    getPayOverview(db, user),
    getCardData(db, user.timeZone),
    getDebtsData(db, user.timeZone),
    getFixedPockets(db),
    db
      .from("fixed_expenses")
      .select("id, due_day, per_period")
      .eq("active", true)
      .is("card_from", null),
  ]);
  if (fixedExpenses.error) throw new Error("No se pudieron cargar los gastos fijos.");
  const today = pay.today;
  const spending = pay.period
    ? await getPeriodSpending(db, user, pay.period.id, formatIsoDate(today), card, debts)
    : null;

  const payments: PaymentInput[] = [];
  // Gastos fijos (menos los que paga la tarjeta sola): los vencimientos sin pagar de la quincena,
  // también los atrasados, y el próximo de cada uno aunque caiga en la quincena siguiente.
  const notByCard = new Set(fixedExpenses.data.map((row) => row.id));
  for (const item of pay.items) {
    if (item.paidAmount !== null || !notByCard.has(item.fixedExpenseId)) continue;
    payments.push({
      key: `fixed:${item.fixedExpenseId}`,
      name: item.name,
      label: item.name,
      dueOn: parseIsoDate(item.dueOn)!,
      coverage: coverageOf(item.balance, item.total),
      href: fixedPocketPath(item.fixedExpenseId),
    });
  }
  for (const row of fixedExpenses.data) {
    const pocket = fixedPockets.get(row.id);
    // Lo que se paga una parte cada quincena ya salió arriba: no tiene un día fijo del mes.
    if (!pocket || row.per_period) continue;
    const dueOn = nextFixedDue(today, row.due_day);
    const due = formatIsoDate(dueOn);
    // shortcut: un pago adelantado de un vencimiento de la quincena siguiente no se ve aquí y
    // seguiría avisando; si pasa seguido, leer los pagos por `fixed_due_on`.
    if (pay.items.some((item) => item.fixedExpenseId === row.id && item.dueOn >= due)) continue;
    payments.push({
      key: `fixed:${row.id}`,
      name: pocket.fixed.name,
      label: pocket.fixed.name,
      dueOn,
      coverage: pocketProgress(pocket.balance, pocket.fixed.amount).ready
        ? "full"
        : pocket.balance > 0
          ? "partial"
          : "none",
      href: fixedPocketPath(row.id),
    });
  }

  const cardNext = card ? cardStatus(card, today).next : null;
  if (cardNext) {
    const held = spending ? cardSetAside(spending, cardNext.amount).held : 0;
    payments.push({
      key: "card",
      name: "Tarjeta de crédito",
      label: "la tarjeta",
      dueOn: cardNext.dueOn,
      coverage: coverageOf(held, cardNext.amount),
      href: DEBTS_PATH,
    });
  }
  for (const debt of debts) {
    const next = debt.balance > 0 ? debtStatus(debt, today).next : null;
    if (!next) continue;
    const held = spending
      ? cardSetAside({ card: spending.debts, available: spending.available }, next.amount).held
      : 0;
    payments.push({
      key: `debt:${debt.id}`,
      name: debt.name,
      label: debt.name,
      dueOn: next.dueOn,
      coverage: coverageOf(held, next.amount),
      href: debtPath(debt.id),
    });
  }

  const cashReconciled = settings.cashReminder ? await reconciledCashOn(db, today) : false;

  return computeAlerts({
    today,
    settings,
    payments,
    paydayLate: pay.period && pay.next.days < 0 ? pay.next.date : null,
    paydayHref: `/me-pagaron?volver=${encodeURIComponent("/")}`,
    budgets: (spending?.categories ?? []).map((row) => ({
      key: row.category_id ?? "sin-categoria",
      name: row.name,
      planned: row.planned ?? 0,
      spent: row.spent,
    })),
    periodId: pay.period?.id ?? null,
    budgetsHref: QUINCENA_PATH,
    cashReconciled,
    cashHref: "/cuadrar/efectivo",
  });
}

/** Si ya se cuadró el efectivo ese día. */
async function reconciledCashOn(db: Db, date: CalendarDate) {
  const { data, error } = await db
    .from("movements")
    .select("id, pockets!movements_user_id_pocket_id_fkey!inner(kind)")
    .eq("origin", "reconciliation")
    .eq("occurred_on", formatIsoDate(date))
    .eq("pockets.kind", "cash")
    .limit(1);
  if (error) throw new Error(`No se pudo revisar el cuadre: ${error.message}`);
  return data.length > 0;
}
