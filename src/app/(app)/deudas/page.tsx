import { Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Screen, ScreenFallback } from "@/components/onboarding/screen";
import { AppHeader } from "@/components/app/app-header";
import { SPENDING_STATE } from "@/components/pay-periods/spending-cards";
import { buttonVariants } from "@/components/ui/button";
import { getCardData, settleCard } from "@/lib/credit-card/data";
import { getDebtsData, settleDebts, type DebtData } from "@/lib/debts/data";
import { debtPath, NEW_DEBT_PATH } from "@/lib/debts/paths";
import { debtStatus, type DebtStatus } from "@/lib/debts/schedule";
import {
  ADVANCE_PATH,
  CARD_PAY_PATH,
  CARD_RECONCILE_PATH,
  DEBTS_PATH,
} from "@/lib/credit-card/paths";
import { cardSetAside, cardStatus, type CardItemStatus } from "@/lib/credit-card/schedule";
import { compareDates, formatIsoDate, todayInTimeZone, type CalendarDate } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { openApp } from "@/lib/movements/data";
import { onDayLabel } from "@/lib/movements/format";
import { stepPath } from "@/lib/onboarding/steps";
import { getCurrentPeriod } from "@/lib/pay-periods/data";
import { getPeriodSpending } from "@/lib/pay-periods/spending-data";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Deudas" };

/** Deudas: cuánto se debe en total, la tarjeta de crédito y las demás deudas. */
export default function DebtsPage() {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <Debts />
    </Suspense>
  );
}

async function Debts() {
  const { user, db } = await openApp();
  const today = todayInTimeZone(user.timeZone);
  await settleCard(db, user.timeZone);
  await settleDebts(db, user.timeZone);
  const [card, debts, period] = await Promise.all([
    getCardData(db, user.timeZone),
    getDebtsData(db, user.timeZone),
    getCurrentPeriod(db),
  ]);
  const money = (amount: number) => formatMoney(amount, { currency: user.currency });

  const spending = period
    ? await getPeriodSpending(db, user, period.id, formatIsoDate(today), card, debts)
    : null;
  const cardView = card ? cardStatus(card, today) : null;
  const others = debts
    .filter((debt) => debt.balance > 0)
    .map((debt) => ({ debt, status: debtStatus(debt, today) }));
  const paidOff = debts.filter((debt) => debt.balance <= 0);

  const cardDebt = Math.max(0, card?.debt ?? 0);
  const othersDebt = others.reduce((total, { debt }) => total + debt.balance, 0);
  const debt = cardDebt + othersDebt;
  // Lo pagado sale de la deuda real, para que cuadre con la cifra grande. El total solo suma lo
  // que aún se está pagando: lo ya terminado sale de la cuenta.
  const cardOriginal = Math.max(
    cardDebt,
    (cardView?.items ?? []).reduce((total, item) => total + item.principal, 0),
  );
  const original =
    cardOriginal +
    others.reduce((total, { debt }) => total + Math.max(debt.balance, debt.principal), 0);
  const paid = original - debt;
  const next = cardView?.next ?? null;
  const setAside = next && spending ? cardSetAside(spending, next.amount) : null;
  // Falta apartar cuando la plata no alcanza para lo que la quincena ya debía guardar.
  const short = spending
    ? Math.min(spending.card + spending.debts, Math.max(0, -spending.available))
    : 0;
  const late = (next?.late ?? 0) + others.reduce((total, { status }) => total + status.late, 0);
  const state = SPENDING_STATE[late > 0 ? "bad" : short > 0 ? "regular" : "good"];
  const sorted = (cardView?.items ?? []).toSorted(
    (a, b) => compareDates(a.next!.dueOn, b.next!.dueOn) || a.name.localeCompare(b.name),
  );

  // La cuota del mes de todo: la tarjeta y cada deuda, con lo atrasado.
  const bills = [
    ...(cardView?.bill ? [cardView.bill] : []),
    ...others.map(({ status }) => ({ ...status.bill!, late: status.late })),
  ].filter((bill) => bill.paid || bill.amount > 0);
  const pendingBills = bills.filter((bill) => !bill.paid);
  const month = {
    paid: bills.length > 0 && pendingBills.length === 0,
    amount: pendingBills.length
      ? pendingBills.reduce((total, bill) => total + bill.amount, 0)
      : bills.reduce((total, bill) => total + bill.total, 0),
    late: pendingBills.some((bill) => bill.late > 0),
    dueOn: pendingBills.map((bill) => bill.dueOn).toSorted(compareDates)[0] ?? null,
  };

  return (
    <Screen>
      <div className="flex flex-col gap-3 text-[15px] leading-[1.35]">
        <AppHeader
          name={user.name}
          title="Deudas"
          action={
            <Link
              href={NEW_DEBT_PATH}
              className="flex h-11 items-center gap-1 rounded-full bg-primary pr-3.5 pl-2.5 text-sm font-semibold text-primary-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <Plus aria-hidden="true" className="size-4" />
              Nueva deuda
            </Link>
          }
        />

        <section className={cn("flex flex-col gap-1 rounded-[28px] border p-5", state.card)}>
          <p className={state.text}>Hoy debes en total</p>
          <p className="font-display text-[clamp(40px,12.8vw,50px)] leading-[1.05] font-bold tracking-[-0.03em] tabular-nums">
            {money(debt)}
          </p>
          {debt > 0 && (
            <div
              role="img"
              aria-label={`Has pagado ${money(paid)} de ${money(original)}`}
              className="mt-3 h-2 rounded-full bg-white/10"
            >
              <div
                className={cn(
                  "h-2 rounded-full",
                  late > 0 ? "bg-gasto" : short > 0 ? "bg-apartado" : "bg-libre",
                )}
                style={{ width: `${Math.min(100, (paid / original) * 100)}%` }}
              />
            </div>
          )}
          <p className={cn("mt-2 text-sm", state.text)}>
            <span className={cn("font-semibold", state.strong)}>
              {late > 0
                ? "Tienes un pago atrasado"
                : short > 0
                  ? "Falta apartar un pago"
                  : debt > 0
                    ? "Vas al día"
                    : "No debes nada"}
            </span>
            {late > 0
              ? ` · ${money(late)} ya venció`
              : short > 0
                ? ` · faltan ${money(short)} por apartar`
                : debt > 0 && ` · ya pagaste ${money(paid)} de ${money(original)}`}
          </p>
          {debt > 0 && (
            <div className="mt-3 flex items-baseline justify-between gap-3 border-t border-white/10 pt-3">
              <span className={state.text}>
                Cuota este mes
                {month.dueOn && (
                  <span className="text-[13px]">
                    {" "}
                    · {compareDates(month.dueOn, today) < 0 ? "venció " : "vence "}
                    {onDayLabel(formatIsoDate(month.dueOn), today)}
                  </span>
                )}
              </span>
              {bills.length > 0 ? (
                <span className="flex items-baseline gap-2.5">
                  <span className="font-semibold tabular-nums">{money(month.amount)}</span>
                  <span
                    className={cn(
                      "text-sm font-semibold",
                      month.paid ? "text-libre" : month.late ? "text-gasto" : "text-apartado",
                    )}
                  >
                    {month.paid ? "Pagada" : month.late ? "Atrasada" : "Pendiente"}
                  </span>
                </span>
              ) : (
                <span className={cn("font-semibold", state.strong)}>No tienes</span>
              )}
            </div>
          )}
        </section>

        {card ? (
          <section className="flex flex-col gap-4 rounded-[28px] bg-card px-5 pt-[18px] pb-5">
            <div className="flex flex-col gap-[3px]">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="font-display text-lg font-semibold">Tarjeta de crédito</h2>
                <span className="font-display text-lg font-semibold tabular-nums">
                  {money(cardDebt)}
                </span>
              </div>
              {next ? (
                <p className="flex flex-wrap items-center gap-x-[7px] text-[13px] text-muted-foreground">
                  {compareDates(next.dueOn, today) < 0
                    ? `Debes pagar ${money(next.amount)} ya`
                    : `Pagas ${money(next.amount)} ${onDayLabel(formatIsoDate(next.dueOn), today)}`}
                  {setAside && (
                    <>
                      <span
                        aria-hidden="true"
                        className={cn(
                          "size-1.5 rounded-full",
                          setAside.held > 0 ? "bg-apartado" : "bg-muted-foreground",
                        )}
                      />
                      {setAside.ready
                        ? "ya apartado"
                        : setAside.held > 0
                          ? `${money(setAside.held)} apartado`
                          : "se aparta de tus quincenas"}
                    </>
                  )}
                </p>
              ) : (
                <p className="text-[13px] text-muted-foreground">No tienes pagos pendientes.</p>
              )}
            </div>

            {sorted.map((item) => (
              <CardItemRow key={item.id} item={item} today={today} money={money} />
            ))}

            {cardDebt > 0 && (
              <Link
                href={CARD_PAY_PATH}
                className={cn(buttonVariants({ variant: "outline" }), "w-full")}
              >
                Pagar la tarjeta
              </Link>
            )}
            <div className="-mt-1.5 flex justify-center gap-1">
              {[
                {
                  href: `${ADVANCE_PATH}?volver=${encodeURIComponent(DEBTS_PATH)}`,
                  label: "Registrar un avance",
                },
                { href: CARD_RECONCILE_PATH, label: "Cuadrar con el banco" },
              ].map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  className="flex h-11 items-center rounded-full px-2.5 text-sm font-semibold whitespace-nowrap text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  {link.label}
                </Link>
              ))}
            </div>
          </section>
        ) : (
          <section className="flex flex-col gap-3 rounded-[28px] bg-card p-5">
            <p className="font-display text-lg font-semibold">No tienes tarjeta registrada</p>
            <p className="-mt-1.5 text-muted-foreground">
              Si tienes una, agrégala con su día de corte y de pago, y lo que debes hoy.
            </p>
            <Link
              href={stepPath(4)}
              className={cn(buttonVariants({ variant: "outline" }), "w-full")}
            >
              Agregar mi tarjeta
            </Link>
          </section>
        )}

        {others.length > 0 && (
          <section className="flex flex-col gap-4 rounded-[28px] bg-card px-5 pt-[18px] pb-5">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="font-display text-lg font-semibold">Otras deudas</h2>
              <span className="font-display text-lg font-semibold tabular-nums">
                {money(othersDebt)}
              </span>
            </div>
            {others.map(({ debt, status }) => (
              <DebtRow key={debt.id} debt={debt} status={status} today={today} money={money} />
            ))}
          </section>
        )}

        {paidOff.length > 0 && (
          <section className="flex flex-col gap-1 rounded-[24px] bg-card px-5 py-3">
            <h2 className="py-1 text-[13px] font-semibold text-muted-foreground">Ya pagadas</h2>
            {paidOff.map((debt) => (
              <Link
                key={debt.id}
                href={debtPath(debt.id)}
                className="flex min-h-11 items-center justify-between gap-3 rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span className="truncate">{debt.name}</span>
                <span className="text-sm font-semibold text-libre">Pagada</span>
              </Link>
            ))}
          </section>
        )}

        {card?.rateIsEstimated && (
          <p className="px-1 text-[13px] text-muted-foreground">
            Las cuotas de la tarjeta usan un interés estimado de {card.terms.monthlyRate} % al mes.
            Si sabes el de tu tarjeta,{" "}
            <Link href={stepPath(4)} className="font-semibold text-foreground underline">
              cámbialo
            </Link>
            .
          </p>
        )}
      </div>
    </Screen>
  );
}

/** Una deuda que no pasa por la tarjeta, con su próxima cuota. Abre su pantalla. */
function DebtRow({
  debt,
  status,
  today,
  money,
}: {
  debt: DebtData;
  status: DebtStatus;
  today: CalendarDate;
  money: (amount: number) => string;
}) {
  const next = status.next;
  const when = next ? onDayLabel(formatIsoDate(next.dueOn), today) : "";
  const detail =
    status.late > 0
      ? `Venció ${when} · faltan ${money(status.late)}`
      : !next
        ? "Sin cuotas pendientes"
        : debt.dueDate
          ? `Pago único · ${money(next.amount)} ${when}`
          : `Cuota ${next.number} de ${status.count} · ${money(next.amount)} ${when}`;
  return (
    <Link
      href={debtPath(debt.id)}
      className="flex flex-col gap-2 rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate">{debt.name}</span>
          <span
            className={cn("text-[13px]", status.late > 0 ? "text-gasto" : "text-muted-foreground")}
          >
            {detail}
          </span>
        </div>
        <span className="shrink-0 font-semibold tabular-nums">{money(debt.balance)}</span>
      </div>
      {status.count > 1 && (
        <div
          role="img"
          aria-label={`${status.paid} de ${status.count} cuotas pagadas`}
          className="h-1.5 rounded-full bg-border"
        >
          <div
            className="h-1.5 rounded-full bg-foreground"
            style={{ width: `${(status.paid / status.count) * 100}%` }}
          />
        </div>
      )}
    </Link>
  );
}

/** Una compra, un avance o un cobro de la tarjeta, con su próxima cuota. */
function CardItemRow({
  item,
  today,
  money,
}: {
  item: CardItemStatus;
  today: CalendarDate;
  money: (amount: number) => string;
}) {
  const next = item.next!;
  const when = onDayLabel(formatIsoDate(next.dueOn), today);
  const multiple = item.installmentsCount > 1;
  const detail =
    item.late > 0
      ? `Venció ${when} · faltan ${money(item.late)}`
      : multiple
        ? `Cuota ${next.number} de ${item.installmentsCount} · ${money(next.amount)} al mes`
        : `1 cuota · la pagas ${when}`;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate">{item.name}</span>
          <span
            className={cn("text-[13px]", item.late > 0 ? "text-gasto" : "text-muted-foreground")}
          >
            {detail}
          </span>
        </div>
        <span className="shrink-0 font-semibold tabular-nums">{money(item.remaining)}</span>
      </div>
      {multiple && (
        <div
          role="img"
          aria-label={`${item.paid} de ${item.installmentsCount} cuotas pagadas`}
          className="h-1.5 rounded-full bg-border"
        >
          <div
            className="h-1.5 rounded-full bg-foreground"
            style={{ width: `${(item.paid / item.installmentsCount) * 100}%` }}
          />
        </div>
      )}
    </div>
  );
}
