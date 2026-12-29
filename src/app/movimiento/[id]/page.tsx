import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";

import { AdvanceForm } from "@/components/credit-card/advance-form";
import { CardPaymentForm } from "@/components/credit-card/payment-form";
import { ConfirmDelete } from "@/components/movements/confirm-delete";
import { MovementForm, TransferForm } from "@/components/movements/movement-form";
import { ItemHeader, Screen, ScreenFallback } from "@/components/onboarding/screen";
import { PaydayForm } from "@/components/pay-periods/payday-form";
import { buttonVariants } from "@/components/ui/button";
import { ADVANCE_POCKETS, DEBTS_PATH } from "@/lib/credit-card/paths";
import { GOALS_PATH } from "@/lib/goals/paths";
import { formatMoney } from "@/lib/money";
import {
  getMovement,
  getPaymentInterest,
  getTransferFee,
  openApp,
  type MovementRow,
} from "@/lib/movements/data";
import { dayLabel, PAYDAY_LABEL, POCKET_LABELS } from "@/lib/movements/format";
import { movementFormData } from "@/lib/movements/form-data";
import { safeReturnPath } from "@/lib/movements/validation";
import { getRecentPeriods } from "@/lib/pay-periods/data";
import { instanceFromRow } from "@/lib/pay-periods/schedule";
import { payOptionLabel } from "@/lib/pay-periods/summary";
import { fixedPocketPath } from "@/lib/pockets/fixed";
import { cardReconciliationLabel, reconciliationLabel } from "@/lib/pockets/pockets";
import { cn } from "@/lib/utils";
import { addDays, todayInTimeZone, type CalendarDate } from "@/lib/dates";

import { deletePay, updatePay } from "../../(app)/quincena/actions";
import {
  deleteMovement,
  saveAdvance,
  saveCardPayment,
  saveDebtPayment,
  saveMovement,
  saveTransfer,
} from "../../movimientos/actions";

export const metadata: Metadata = { title: "Movimiento" };

type Props = Pick<PageProps<"/movimiento/[id]">, "params" | "searchParams">;

export default function MovementPage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <Movement params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Movement({ params, searchParams }: Props) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const back = safeReturnPath([(await searchParams).volver].flat()[0] ?? "/movimientos");

  const { user, db } = await openApp();
  const movement = await getMovement(db, id);
  if (!movement) notFound();

  // Lo que entra, sale o se paga desde el bolsillo de un gasto fijo (o de una meta) se maneja
  // desde el bolsillo.
  const fixedPocket = [movement.pockets, movement.to_pocket].find(
    (pocket) => pocket?.kind === "fixed_expense" || pocket?.kind === "goal",
  );
  if (fixedPocket) {
    return (
      <PocketMovementDetail
        movement={movement}
        pocket={fixedPocket}
        back={back}
        today={todayInTimeZone(user.timeZone)}
        currency={user.currency}
      />
    );
  }

  // Un pago de otra deuda: se corrige con el mismo formulario de la tarjeta.
  const debtId = movement.to_pocket?.kind === "debt" ? movement.to_pocket.debt_id : null;
  if (movement.kind === "transfer" && debtId) {
    const today = todayInTimeZone(user.timeZone);
    const interest = await getPaymentInterest(db, movement.id);
    return (
      <Screen>
        <ItemHeader
          backHref={back}
          title="Pago de deuda"
          action={
            <ConfirmDelete
              action={deleteMovement.bind(null, movement.id, back)}
              title="¿Borrar este pago?"
              description={`Se quita del historial: la plata vuelve y lo que debes en ${movement.to_pocket?.name ?? "la deuda"} sube otra vez. No se puede deshacer.`}
            />
          }
        />
        <PaymentSplit movement={movement} interest={interest} currency={user.currency} />
        <CardPaymentForm
          action={saveDebtPayment.bind(null, debtId, movement.id, back)}
          pockets={ADVANCE_POCKETS}
          shortcuts={null}
          setAside={false}
          currency={user.currency}
          today={today}
          minDate={addDays(today, -62)}
          initial={{
            amount: movement.amount,
            pocket: movement.pockets?.kind === "cash" ? "cash" : "account",
            date: movement.occurred_on,
          }}
          autoFocus={false}
          label="Pago de deuda"
        />
      </Screen>
    );
  }

  // Un pago de la tarjeta: se corrige con su formulario.
  if (movement.kind === "transfer" && movement.to_pocket?.kind === "credit_card") {
    const today = todayInTimeZone(user.timeZone);
    const interest = await getPaymentInterest(db, movement.id);
    return (
      <Screen>
        <ItemHeader
          backHref={back}
          title="Pago de tarjeta"
          action={
            <ConfirmDelete
              action={deleteMovement.bind(null, movement.id, back)}
              title="¿Borrar este pago?"
              description="Se quita del historial: la plata vuelve y la deuda de la tarjeta sube otra vez. No se puede deshacer."
            />
          }
        />
        <PaymentSplit movement={movement} interest={interest} currency={user.currency} />
        <CardPaymentForm
          action={saveCardPayment.bind(null, movement.id, back)}
          pockets={ADVANCE_POCKETS}
          shortcuts={null}
          setAside={false}
          currency={user.currency}
          today={today}
          minDate={addDays(today, -62)}
          initial={{
            amount: movement.amount,
            pocket: movement.pockets?.kind === "cash" ? "cash" : "account",
            date: movement.occurred_on,
          }}
          autoFocus={false}
        />
      </Screen>
    );
  }

  // El cobro de un gasto fijo que se paga con la tarjeta: lo anota la app sola, no se edita.
  if (
    movement.kind === "transfer" &&
    movement.pockets?.kind === "credit_card" &&
    movement.installment_plans.length === 0
  ) {
    return (
      <AutomaticDetail
        title={`${movement.description ?? "Gasto fijo"} con la tarjeta`}
        back={back}
        rows={[
          ["Valor", formatMoney(movement.amount, { currency: user.currency })],
          ["Sale de", "Tarjeta"],
          ["Fecha", dayLabel(movement.occurred_on, todayInTimeZone(user.timeZone))],
        ]}
        note="Lo anotó la app el día del cobro: la tarjeta pagó el gasto fijo y la deuda subió. Lo que tenías separado en su bolsillo pasó a la cuota de la tarjeta. Si el banco cobró otro valor, cuadra la tarjeta."
        link={{ href: DEBTS_PATH, label: "Ver la tarjeta" }}
      />
    );
  }

  // Un avance de la tarjeta: se corrige con su formulario; el bolsillo donde entró no cambia.
  if (movement.kind === "transfer" && movement.pockets?.kind === "credit_card") {
    const form = await movementFormData(db, user, "expense");
    if (!form.cardRate) notFound();
    return (
      <Screen>
        <ItemHeader
          backHref={back}
          title="Avance"
          action={
            <ConfirmDelete
              action={deleteMovement.bind(null, movement.id, back)}
              title="¿Borrar este avance?"
              description="Se quita del historial con sus cuotas, y la plata y la deuda vuelven a como estaban. No se puede deshacer."
            />
          }
        />
        <AdvanceForm
          action={saveAdvance.bind(null, movement.id, back)}
          pockets={ADVANCE_POCKETS}
          editing
          rate={form.cardRate}
          currency={user.currency}
          today={form.today}
          minDate={form.minDate}
          initial={{
            amount: movement.amount,
            pocket: movement.to_pocket?.kind === "cash" ? "cash" : "account",
            installments: movement.installment_plans[0]?.installments_count ?? 1,
            date: movement.occurred_on,
          }}
          autoFocus={false}
        />
      </Screen>
    );
  }

  if (movement.kind === "transfer") {
    const direction = movement.pockets?.kind === "account" ? "withdrawal" : "deposit";
    const [form, fee] = await Promise.all([
      movementFormData(db, user, "expense"),
      direction === "withdrawal" ? getTransferFee(db, movement.id) : null,
    ]);
    const noun = direction === "withdrawal" ? "retiro" : "consignación";
    return (
      <Screen>
        <ItemHeader
          backHref={back}
          title={direction === "withdrawal" ? "Retiro" : "Consignación"}
          action={
            <ConfirmDelete
              action={deleteMovement.bind(null, movement.id, back)}
              title={
                direction === "withdrawal" ? "¿Borrar este retiro?" : "¿Borrar esta consignación?"
              }
              description={`Se quita del historial y la plata vuelve a como estaba antes de ${direction === "withdrawal" ? "este" : "esta"} ${noun}${fee ? ", también su costo" : ""}. No se puede deshacer.`}
            />
          }
        />
        <TransferForm
          action={saveTransfer.bind(null, direction, movement.id, back)}
          direction={direction}
          today={form.today}
          minDate={form.minDate}
          initial={{
            amount: movement.amount,
            date: movement.occurred_on,
            description: movement.description ?? undefined,
            fee,
          }}
          autoFocus={false}
        />
      </Screen>
    );
  }

  // Un pago de quincena: se corrige con su propio formulario, porque abrió una quincena.
  // Solo el último: los anteriores ya son historia.
  if (movement.origin === "payday") {
    const [latest] = await getRecentPeriods(db, 1);
    const today = todayInTimeZone(user.timeZone);
    const pocket = movement.pockets?.kind === "cash" ? "cash" : "account";
    if (latest?.movement_id === movement.id) {
      return (
        <Screen>
          <ItemHeader
            backHref={back}
            title={PAYDAY_LABEL}
            action={
              <ConfirmDelete
                action={deletePay.bind(null, latest.id, back)}
                title="¿Borrar este pago?"
                description="Se borra este pago, y la plata que se separó con él deja de estar separada. No se puede deshacer."
              />
            }
          />
          <PaydayForm
            action={updatePay.bind(null, latest.id, back)}
            today={today}
            minDate={addDays(today, -62)}
            initial={{ amount: movement.amount, date: movement.occurred_on, pocket }}
            note="Si cambias el valor o la fecha, lo que separó la quincena se ajusta solo."
            autoFocus={false}
            pay={{
              label: user.payDays.length > 1 ? "Quincena" : "Mes",
              fixed: payOptionLabel(instanceFromRow(latest), user.payDays),
            }}
          />
        </Screen>
      );
    }
    return (
      <Screen>
        <ItemHeader backHref={back} title={PAYDAY_LABEL} />
        <dl className="flex flex-col divide-y divide-border rounded-[24px] bg-card px-5">
          {[
            ["Valor", formatMoney(movement.amount, { currency: user.currency })],
            ["Bolsillo", POCKET_LABELS[pocket]],
            ["Fecha", dayLabel(movement.occurred_on, today)],
          ].map(([term, detail]) => (
            <div key={term} className="flex min-h-14 items-center justify-between gap-3">
              <dt className="text-muted-foreground">{term}</dt>
              <dd className="font-semibold tabular-nums">{detail}</dd>
            </div>
          ))}
        </dl>
        <p className="px-1 text-[13px] text-muted-foreground">
          Este pago abrió una quincena que ya terminó. Solo se puede corregir el último pago.
        </p>
      </Screen>
    );
  }

  // Lo que registró un cuadre no se edita: si estuvo mal, se borra y se cuadra de nuevo.
  if (movement.origin === "reconciliation") {
    const onCard = movement.pockets?.kind === "credit_card" || movement.pockets?.kind === "debt";
    const label = onCard
      ? cardReconciliationLabel(movement.kind)
      : reconciliationLabel(movement.kind);
    const pocket = POCKET_LABELS[movement.pockets?.kind ?? ""] ?? movement.pockets?.name ?? "";
    const rows = [
      ["Valor", formatMoney(movement.amount, { currency: user.currency })],
      ["Bolsillo", pocket],
      ["Fecha", dayLabel(movement.occurred_on, todayInTimeZone(user.timeZone))],
    ];
    return (
      <Screen>
        <ItemHeader
          backHref={back}
          title={label}
          action={
            <ConfirmDelete
              action={deleteMovement.bind(null, movement.id, back)}
              title={`¿Borrar este ${label.toLowerCase()}?`}
              description={`${pocket} vuelve al saldo que tenía antes del cuadre. No se puede deshacer.`}
            />
          }
        />
        <dl className="flex flex-col divide-y divide-border rounded-[24px] bg-card px-5">
          {rows.map(([term, detail]) => (
            <div key={term} className="flex min-h-14 items-center justify-between gap-3">
              <dt className="text-muted-foreground">{term}</dt>
              <dd className="font-semibold tabular-nums">{detail}</dd>
            </div>
          ))}
        </dl>
        <p className="px-1 text-[13px] text-muted-foreground">
          {onCard
            ? movement.kind === "expense"
              ? "Lo registró el cuadre de la tarjeta: el banco decía que debías más de lo que la app calculaba."
              : "Lo registró el cuadre de la tarjeta: el banco decía que debías menos de lo que la app calculaba."
            : movement.kind === "expense"
              ? "Lo registró el cuadre de saldo: tenías menos plata de la que la app calculaba."
              : "Lo registró el cuadre de saldo: tenías más plata de la que la app calculaba."}{" "}
          No se edita; si estuvo mal, bórralo y vuelve a cuadrar.
        </p>
      </Screen>
    );
  }

  const kind = movement.kind;
  const form = await movementFormData(db, user, kind, movement.category_id);
  const noun = kind === "expense" ? "gasto" : "ingreso";

  return (
    <Screen>
      <ItemHeader
        backHref={back}
        title={kind === "expense" ? "Gasto" : "Ingreso"}
        action={
          <ConfirmDelete
            action={deleteMovement.bind(null, movement.id, back)}
            title={`¿Borrar este ${noun}?`}
            description={
              movement.counted_on
                ? "Se quita del historial. Tu saldo se mantiene igual, porque ya estaba contemplado cuando lo contaste. No se puede deshacer."
                : "Se quita del historial y de tus saldos. No se puede deshacer."
            }
          />
        }
      />
      <MovementForm
        action={saveMovement.bind(null, kind, movement.id, back)}
        kind={kind}
        categories={form.categories}
        otherCategoryId={form.otherCategoryId}
        pockets={form.pockets}
        cardPocketId={form.cardPocketId}
        cardRate={form.cardRate}
        today={form.today}
        minDate={form.minDate}
        initial={{
          amount: movement.amount,
          categoryId: movement.category_id ?? undefined,
          pocketId: movement.pocket_id,
          date: movement.occurred_on,
          description: movement.description ?? undefined,
          installments: movement.installment_plans[0]?.installments_count,
        }}
        autoFocus={false}
      />
    </Screen>
  );
}

/**
 * Un movimiento de un bolsillo de gasto fijo: lo que apartó la quincena, lo que se apartó o
 * sacó a mano, o el pago del gasto. Se ve aquí y se maneja desde el bolsillo; lo hecho a mano
 * se puede borrar (un pago borrado vuelve a quedar pendiente).
 */
function PocketMovementDetail({
  movement,
  pocket,
  back,
  today,
  currency,
}: {
  movement: MovementRow;
  pocket: { kind: string; name: string; fixed_expense_id: string | null };
  back: string;
  today: CalendarDate;
  currency: string;
}) {
  const isPayment = movement.kind === "expense";
  // El pago que anotó la tarjeta cuelga de su cobro: se maneja desde la tarjeta.
  const byCard = isPayment && movement.parent_id !== null;
  const isAutomatic = movement.origin === "set_aside" || byCard;
  const goal = pocket.kind === "goal";
  const label = (kind: string | undefined, name: string | undefined) =>
    kind === "fixed_expense"
      ? `Bolsillo ${name ?? ""}`
      : kind === "goal"
        ? `Meta ${name ?? ""}`
        : (POCKET_LABELS[kind ?? ""] ?? "");
  const into = movement.to_pocket?.kind === pocket.kind;
  const title = isPayment
    ? (movement.description ?? `Pago ${pocket.name}`)
    : goal
      ? into
        ? `Aporte a ${pocket.name}`
        : `Retiro de ${pocket.name}`
      : into
        ? `Separado ${pocket.name}`
        : `Sacado de ${pocket.name}`;
  const rows = [
    ["Valor", formatMoney(movement.amount, { currency })],
    ...(isPayment
      ? [["Sale de", label(movement.pockets?.kind, movement.pockets?.name)]]
      : [
          ["Sale de", label(movement.pockets?.kind, movement.pockets?.name)],
          ["Entra a", label(movement.to_pocket?.kind, movement.to_pocket?.name)],
        ]),
    ["Fecha", dayLabel(movement.occurred_on, today)],
  ];

  return (
    <Screen>
      <ItemHeader
        backHref={back}
        title={title}
        action={
          isAutomatic ? undefined : (
            <ConfirmDelete
              action={deleteMovement.bind(null, movement.id, back)}
              title={isPayment ? "¿Borrar este pago?" : "¿Borrar este movimiento?"}
              description={
                isPayment
                  ? "La plata vuelve al bolsillo y el pago queda pendiente. No se puede deshacer."
                  : "La plata vuelve a como estaba antes. No se puede deshacer."
              }
            />
          )
        }
      />
      <dl className="flex flex-col divide-y divide-border rounded-[24px] bg-card px-5">
        {rows.map(([term, detail]) => (
          <div key={term} className="flex min-h-14 items-center justify-between gap-3">
            <dt className="text-muted-foreground">{term}</dt>
            <dd className="min-w-0 truncate font-semibold tabular-nums">{detail}</dd>
          </div>
        ))}
      </dl>
      {isAutomatic && (
        <p className="px-1 text-[13px] text-muted-foreground">
          {byCard
            ? "Lo pagó la tarjeta el día del cobro: la app lo anotó sola y la plata del bolsillo pasó a la cuota de la tarjeta."
            : goal
              ? "Estaba separada para esta meta y la app la pasó cuando registraste tu pago siguiente. Si la necesitas, entra a Metas y toca «Sacar»."
              : "La app separó esta plata cuando registraste tu pago. Si la necesitas, entra al bolsillo y toca «Sacar»."}
        </p>
      )}
      {(pocket.fixed_expense_id || goal) && (
        <Link
          href={goal ? GOALS_PATH : fixedPocketPath(pocket.fixed_expense_id!)}
          className={cn(buttonVariants({ variant: "outline", size: "lg" }), "w-full")}
        >
          {goal ? "Ver metas" : "Ver bolsillo"}
        </Link>
      )}
    </Screen>
  );
}

/** Un movimiento que anotó la app sola: se ve, pero no se edita ni se borra. */
function AutomaticDetail({
  title,
  back,
  rows,
  note,
  link,
}: {
  title: string;
  back: string;
  rows: string[][];
  note: string;
  link: { href: string; label: string };
}) {
  return (
    <Screen>
      <ItemHeader backHref={back} title={title} />
      <dl className="flex flex-col divide-y divide-border rounded-[24px] bg-card px-5">
        {rows.map(([term, detail]) => (
          <div key={term} className="flex min-h-14 items-center justify-between gap-3">
            <dt className="text-muted-foreground">{term}</dt>
            <dd className="min-w-0 truncate font-semibold tabular-nums">{detail}</dd>
          </div>
        ))}
      </dl>
      <p className="px-1 text-[13px] text-muted-foreground">{note}</p>
      <Link
        href={link.href}
        className={cn(buttonVariants({ variant: "outline", size: "lg" }), "w-full")}
      >
        {link.label}
      </Link>
    </Screen>
  );
}

/** De un pago de tarjeta o de deuda: cuánto bajó la deuda (capital) y cuánto fue en intereses. */
function PaymentSplit({
  movement,
  interest,
  currency,
}: {
  movement: MovementRow;
  interest: number;
  currency: string;
}) {
  if (interest <= 0) return null;
  const money = (amount: number) => formatMoney(amount, { currency });
  return (
    <p className="rounded-[24px] bg-card px-5 py-4 text-muted-foreground">
      De este pago,{" "}
      <span className="font-semibold text-foreground">{money(movement.amount - interest)}</span>{" "}
      bajaron la deuda y <span className="font-semibold text-foreground">{money(interest)}</span>{" "}
      fueron intereses.
    </p>
  );
}
