import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { Screen, ScreenFallback } from "@/components/onboarding/screen";
import { SPENDING_STATE } from "@/components/pay-periods/spending-cards";
import { buttonVariants } from "@/components/ui/button";
import { cardStatus, getCardData } from "@/lib/credit-card/data";
import { ADVANCE_PATH, DEBTS_PATH } from "@/lib/credit-card/paths";
import { cardSetAside, type CardItemStatus } from "@/lib/credit-card/schedule";
import { compareDates, formatIsoDate, todayInTimeZone, type CalendarDate } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { getBalances, openApp } from "@/lib/movements/data";
import { onDayLabel } from "@/lib/movements/format";
import { stepPath } from "@/lib/onboarding/steps";
import { getCurrentPeriod } from "@/lib/pay-periods/data";
import { getPeriodSpending } from "@/lib/pay-periods/spending-data";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Deudas" };

/** Deudas: cuánto se debe en total y la tarjeta de crédito con lo que se paga en ella. */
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
  const [card, balances, period] = await Promise.all([
    getCardData(db, user.timeZone),
    getBalances(db),
    getCurrentPeriod(db),
  ]);
  const money = (amount: number) => formatMoney(amount, { currency: user.currency });

  if (!card) {
    return (
      <Screen>
        <Title />
        <section className="flex flex-col gap-3 rounded-[28px] bg-card p-5">
          <p className="font-display text-lg font-semibold">No tienes tarjeta registrada</p>
          <p className="-mt-1.5 text-muted-foreground">
            Si tienes una, agrégala con su día de corte y de pago, y lo que debes hoy.
          </p>
          <Link href={stepPath(4)} className={buttonVariants({ className: "w-full" })}>
            Agregar mi tarjeta
          </Link>
        </section>
      </Screen>
    );
  }

  const spending = period
    ? await getPeriodSpending(db, user, period.id, formatIsoDate(today), card)
    : null;
  const { items, next } = cardStatus(card, today);
  const debt = balances.cardDebt ?? 0;
  // Lo pagado sale de la deuda real, para que cuadre con la cifra grande. El total solo suma lo
  // que aún se está pagando: lo ya terminado sale de la cuenta.
  const original = Math.max(
    debt,
    items
      .filter((item) => item.kind !== "subscription")
      .reduce((total, item) => total + item.principal, 0),
  );
  const paid = original - debt;
  const setAside = next && spending ? cardSetAside(spending, next.amount) : null;
  // Falta apartar cuando la plata no alcanza para lo que la quincena ya debía guardar.
  const short = spending ? Math.min(spending.card, Math.max(0, -spending.available)) : 0;
  const state = SPENDING_STATE[short > 0 ? "regular" : "good"];
  const sorted = items.toSorted(
    (a, b) => compareDates(a.next!.dueOn, b.next!.dueOn) || a.name.localeCompare(b.name),
  );

  return (
    <Screen>
      <div className="flex flex-col gap-3 text-[15px] leading-[1.35]">
        <Title />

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
                className={cn("h-2 rounded-full", short > 0 ? "bg-apartado" : "bg-libre")}
                style={{ width: `${Math.min(100, (paid / original) * 100)}%` }}
              />
            </div>
          )}
          <p className={cn("mt-2 text-sm", state.text)}>
            <span className={cn("font-semibold", state.strong)}>
              {short > 0
                ? "Falta apartar un pago"
                : debt > 0
                  ? "Vas al día"
                  : "No le debes nada a la tarjeta"}
            </span>
            {short > 0
              ? ` · ${money(short)} a la tarjeta`
              : debt > 0 && ` · ya pagaste ${money(paid)} de ${money(original)}`}
          </p>
        </section>

        <section className="flex flex-col gap-4 rounded-[28px] bg-card px-5 pt-[18px] pb-5">
          <div className="flex flex-col gap-[3px]">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="font-display text-lg font-semibold">Tarjeta de crédito</h2>
              <span className="font-display text-lg font-semibold tabular-nums">{money(debt)}</span>
            </div>
            {next ? (
              <p className="flex flex-wrap items-center gap-x-[7px] text-[13px] text-muted-foreground">
                Pagas {money(next.amount)} {onDayLabel(formatIsoDate(next.dueOn), today)}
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

          <div className="-mt-1 flex justify-center">
            <Link
              href={`${ADVANCE_PATH}?volver=${encodeURIComponent(DEBTS_PATH)}`}
              className="flex h-11 items-center rounded-full px-3 text-sm font-semibold text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              Registrar un avance
            </Link>
          </div>
        </section>

        {card.rateIsEstimated && (
          <p className="px-1 text-[13px] text-muted-foreground">
            Las cuotas usan un interés estimado de {card.terms.monthlyRate} % al mes. Si sabes el de
            tu tarjeta,{" "}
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

function Title() {
  return (
    <header className="flex h-11 items-center pb-1 pl-2">
      <h1 className="font-display text-[28px] font-bold tracking-[-0.02em]">Deudas</h1>
    </header>
  );
}

/** Una compra, un avance o un plan mensual de la tarjeta, con su próxima cuota. */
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
  const multiple = item.kind !== "subscription" && item.installmentsCount > 1;
  const detail =
    item.kind === "subscription"
      ? `Cada mes · ${money(next.amount)} ${when}`
      : multiple
        ? `Cuota ${next.number} de ${item.installmentsCount} · ${money(next.amount)} al mes`
        : `1 cuota · la pagas ${when}`;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate">{item.name}</span>
          <span className="text-[13px] text-muted-foreground">{detail}</span>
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
