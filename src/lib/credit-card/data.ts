import "server-only";

import { parseIsoDate, todayInTimeZone, type CalendarDate } from "@/lib/dates";
import type { Db } from "@/lib/movements/data";
import type { ExpenseSplit } from "@/lib/onboarding/estimate";

import type { Card, CardItem, CardPayment } from "./schedule";

export type CardData = Card & {
  id: string;
  pocketId: string;
  rateIsEstimated: boolean;
  split: ExpenseSplit;
};

/**
 * Anota en la tarjeta los cobros de los gastos fijos que se pagan con ella y que ya llegaron.
 * Va antes de leer saldos, para que lo que se muestra ya los incluya.
 */
export async function chargeCardFixedExpenses(db: Db) {
  const { error } = await db.rpc("charge_card_fixed_expenses");
  if (error) throw new Error("No se pudieron anotar los cobros de la tarjeta.");
}

/**
 * La tarjeta con todo lo que se paga en ella: los planes de cuotas (compras, avances y lo que
 * venía de antes), lo que entró sin plan (el saldo con el que empezó y los cobros de los gastos
 * fijos), los pagos y la deuda de hoy. `null` si no hay tarjeta.
 * Los cuadres no son cuotas: corrigen la deuda, y los intereses ya van en las cuotas.
 */
export async function getCardData(db: Db, timeZone: string): Promise<CardData | null> {
  const { data: card, error } = await db
    .from("credit_cards")
    .select("id, pocket_id, statement_day, payment_day, monthly_rate, rate_is_estimated, split")
    .maybeSingle();
  if (error) throw new Error("No se pudo cargar la tarjeta.");
  if (!card) return null;

  const [plans, movements, balance] = await Promise.all([
    db
      .from("installment_plans")
      .select(
        "id, name, kind, principal, installments_count, is_initial, created_at, movements(occurred_on, description, categories(name))",
      )
      .eq("credit_card_id", card.id)
      .in("kind", ["purchase", "advance"])
      .order("created_at"),
    db
      .from("movements")
      .select(
        "id, kind, amount, origin, occurred_on, description, pocket_id, installment_plans(id)",
      )
      .or(`pocket_id.eq.${card.pocket_id},to_pocket_id.eq.${card.pocket_id}`)
      .in("origin", ["manual", "opening_balance"])
      .order("occurred_on")
      .order("created_at"),
    db.rpc("pocket_balance", { p_pocket: card.pocket_id }),
  ]);
  if (plans.error || movements.error || balance.error) {
    throw new Error("No se pudo cargar la tarjeta.");
  }

  const dateOf = (iso: string) => parseIsoDate(iso) as CalendarDate;
  const items: CardItem[] = plans.data.map((plan) => ({
    id: plan.id,
    // Una compra se reconoce por su descripción o, si no tiene, por su categoría.
    name: plan.movements?.description || plan.movements?.categories?.name || plan.name,
    kind: plan.kind === "advance" ? "advance" : "purchase",
    principal: plan.principal,
    installmentsCount: plan.installments_count,
    startsOn: plan.movements
      ? dateOf(plan.movements.occurred_on)
      : todayInTimeZone(timeZone, new Date(plan.created_at)),
    isInitial: plan.is_initial,
    heldInFull: false,
  }));

  // Lo que se debía al empezar ya incluye los planes que venían de antes.
  const initialDebt = plans.data
    .filter((plan) => plan.is_initial)
    .reduce((total, plan) => total + plan.principal, 0);
  const payments: CardPayment[] = [];
  for (const movement of movements.data) {
    if (movement.kind === "transfer" && movement.pocket_id !== card.pocket_id) {
      payments.push({ amount: movement.amount, paidOn: dateOf(movement.occurred_on) });
      continue;
    }
    // Lo que tiene plan ya está arriba; un ingreso en la tarjeta (un reembolso) solo baja la deuda.
    if (movement.installment_plans.length > 0 || movement.kind === "income") continue;
    const opening = movement.origin === "opening_balance";
    const principal = opening ? movement.amount - initialDebt : movement.amount;
    if (principal <= 0) continue;
    items.push({
      id: movement.id,
      name: opening ? "Saldo anterior" : (movement.description ?? "Compra"),
      kind: "purchase",
      principal,
      installmentsCount: 1,
      startsOn: dateOf(movement.occurred_on),
      isInitial: opening,
      // Un traslado de la tarjeta sin plan es el cobro de un gasto fijo.
      heldInFull: movement.kind === "transfer",
    });
  }

  return {
    id: card.id,
    pocketId: card.pocket_id,
    terms: {
      statementDay: card.statement_day,
      paymentDay: card.payment_day,
      monthlyRate: Number(card.monthly_rate),
    },
    rateIsEstimated: card.rate_is_estimated,
    split: card.split,
    items,
    payments,
    debt: -Number(balance.data),
  };
}
