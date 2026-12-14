import "server-only";

import { parseIsoDate, todayInTimeZone, type CalendarDate } from "@/lib/dates";
import type { Db } from "@/lib/movements/data";
import type { ExpenseSplit } from "@/lib/onboarding/estimate";

import { itemStatus, nextCardPayment, type CardItem, type CardTerms } from "./schedule";

/** Nombre de lo que entró a la tarjeta sin plan de cuotas, según de dónde salió. */
const LOOSE_NAMES: Record<string, string> = {
  opening_balance: "Saldo anterior",
  statement: "Cargos del banco",
  reconciliation: "Intereses y cargos",
};

export type CardData = {
  id: string;
  pocketId: string;
  terms: CardTerms;
  rateIsEstimated: boolean;
  split: ExpenseSplit;
  items: CardItem[];
};

/**
 * La tarjeta con todo lo que se paga en ella: los planes de cuotas (compras, avances, planes
 * mensuales y lo que venía de antes) y lo que entró sin plan (el saldo con el que empezó y los
 * cargos del banco), que se paga completo en el próximo pago. `null` si no hay tarjeta.
 */
export async function getCardData(db: Db, timeZone: string): Promise<CardData | null> {
  const { data: card, error } = await db
    .from("credit_cards")
    .select("id, pocket_id, statement_day, payment_day, monthly_rate, rate_is_estimated, split")
    .maybeSingle();
  if (error) throw new Error("No se pudo cargar la tarjeta.");
  if (!card) return null;

  const [plans, loose] = await Promise.all([
    db
      .from("installment_plans")
      .select(
        "id, name, kind, principal, installments_count, is_initial, created_at, movements(occurred_on, description, categories(name))",
      )
      .eq("credit_card_id", card.id)
      .order("created_at"),
    db
      .from("movements")
      .select("id, amount, origin, occurred_on, description, installment_plans(id)")
      .eq("pocket_id", card.pocket_id)
      .eq("kind", "expense")
      .order("occurred_on"),
  ]);
  if (plans.error || loose.error) throw new Error("No se pudo cargar la tarjeta.");

  const dateOf = (iso: string) => parseIsoDate(iso) as CalendarDate;
  const items: CardItem[] = plans.data.map((plan) => ({
    id: plan.id,
    // Una compra se reconoce por su descripción o, si no tiene, por su categoría.
    name: plan.movements?.description || plan.movements?.categories?.name || plan.name,
    kind: plan.kind,
    principal: plan.principal,
    installmentsCount: plan.installments_count,
    startsOn: plan.movements
      ? dateOf(plan.movements.occurred_on)
      : todayInTimeZone(timeZone, new Date(plan.created_at)),
    isInitial: plan.is_initial,
  }));

  // Lo que se debía al empezar ya incluye los planes que venían de antes.
  const initialDebt = plans.data
    .filter((plan) => plan.is_initial && plan.kind !== "subscription")
    .reduce((total, plan) => total + plan.principal, 0);
  for (const movement of loose.data) {
    if (movement.installment_plans.length > 0) continue;
    const opening = movement.origin === "opening_balance";
    const principal = opening ? movement.amount - initialDebt : movement.amount;
    if (principal <= 0) continue;
    items.push({
      id: movement.id,
      name: LOOSE_NAMES[movement.origin] ?? movement.description ?? "Compra",
      kind: "purchase",
      principal,
      installmentsCount: 1,
      startsOn: dateOf(movement.occurred_on),
      isInitial: opening,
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
  };
}

/** Cómo va cada cosa de la tarjeta en una fecha, y cuánto y cuándo es el próximo pago. */
export function cardStatus(card: CardData, today: CalendarDate) {
  const items = card.items
    .map((item) => itemStatus(item, card.terms, today))
    .filter((item) => !item.finished);
  return { items, next: nextCardPayment(items) };
}
