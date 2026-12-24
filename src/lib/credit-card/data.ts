import "server-only";

import { formatIsoDate, parseIsoDate, todayInTimeZone, type CalendarDate } from "@/lib/dates";
import type { Db } from "@/lib/movements/data";
import { FEES_CATEGORY } from "@/lib/movements/validation";
import type { ExpenseSplit } from "@/lib/onboarding/estimate";

import { cardDues, type Card, type CardItem, type CardPayment } from "./schedule";

export type CardData = Card & {
  id: string;
  pocketId: string;
  rateIsEstimated: boolean;
  split: ExpenseSplit;
  /** Lo que tenía separado para el pago al configurar la app; null si no lo dijo. */
  openingSeparated: number | null;
};

const INTEREST_NAME = "Intereses de la tarjeta";

/**
 * Pone al día la tarjeta antes de leer saldos, para que lo que se muestra ya lo incluya:
 * - anota los cobros de los gastos fijos que se pagan con ella y que ya llegaron;
 * - anota en la tarjeta los intereses que cubrió cada pago. Así un pago baja la deuda solo por
 *   el capital, como en el banco, sin tener que cuadrar cada mes. Los intereses de cada pago
 *   cuelgan de él: si el pago se borra, se borran con él; si cambia algo, se recalculan.
 */
export async function settleCard(db: Db, timeZone: string) {
  const { error } = await db.rpc("charge_card_fixed_expenses");
  if (error) throw new Error("No se pudieron anotar los cobros de la tarjeta.");

  const card = await getCardData(db, timeZone);
  if (!card) return;
  const { interest } = cardDues(card.items, card.terms, card.payments);
  await syncPaymentInterest(db, {
    pocketId: card.pocketId,
    payments: card.payments,
    interest,
    name: INTEREST_NAME,
  });
}

/**
 * Deja anotado en un bolsillo de deuda (la tarjeta o una deuda) el interés que cubrió cada pago:
 * un gasto que cuelga del pago, con la fecha del pago. Crea, cambia o borra lo que haga falta.
 */
export async function syncPaymentInterest(
  db: Db,
  {
    pocketId,
    payments,
    interest,
    name,
  }: {
    pocketId: string;
    payments: readonly CardPayment[];
    interest: ReadonlyMap<string, number>;
    name: string;
  },
) {
  if (payments.length === 0) return;
  const [existing, fees] = await Promise.all([
    db
      .from("movements")
      .select("id, amount, occurred_on, parent_id")
      .eq("origin", "statement")
      .in(
        "parent_id",
        payments.map((payment) => payment.id),
      ),
    db
      .from("categories")
      .select("id")
      .eq("kind", "expense")
      .eq("name", FEES_CATEGORY)
      .maybeSingle(),
  ]);
  if (existing.error) throw new Error("No se pudieron cargar los intereses.");

  for (const payment of payments) {
    const amount = interest.get(payment.id) ?? 0;
    const date = formatIsoDate(payment.paidOn);
    const row = existing.data.find((movement) => movement.parent_id === payment.id);
    const result = !row
      ? amount > 0
        ? await db.from("movements").insert({
            kind: "expense",
            origin: "statement",
            amount,
            occurred_on: date,
            pocket_id: pocketId,
            category_id: fees.data?.id ?? null,
            description: name,
            parent_id: payment.id,
          })
        : null
      : amount === 0
        ? await db.from("movements").delete().eq("id", row.id)
        : row.amount !== amount || row.occurred_on !== date
          ? await db.from("movements").update({ amount, occurred_on: date }).eq("id", row.id)
          : null;
    if (result?.error) throw new Error("No se pudieron anotar los intereses.");
  }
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
    .select(
      "id, pocket_id, statement_day, payment_day, monthly_rate, rate_is_estimated, split, opening_separated",
    )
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
      payments.push({
        id: movement.id,
        amount: movement.amount,
        paidOn: dateOf(movement.occurred_on),
      });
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
    openingSeparated: card.opening_separated,
    items,
    payments,
    debt: -Number(balance.data),
  };
}
