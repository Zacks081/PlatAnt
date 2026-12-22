import Link from "next/link";
import { Suspense } from "react";

import { AppHeader } from "@/components/app/app-header";
import { InsightCard, InsightCardFallback } from "@/components/assistant/insight-card";
import { MovementList } from "@/components/movements/movement-list";
import { AvailableToday, SPENDING_STATE } from "@/components/pay-periods/spending-cards";
import { Screen, ScreenFallback } from "@/components/onboarding/screen";
import { AntNotice } from "@/components/reports/ant-notice";
import { buttonVariants } from "@/components/ui/button";
import { getCardData, settleCard } from "@/lib/credit-card/data";
import { getDebtsData, settleDebts } from "@/lib/debts/data";
import { debtStatus } from "@/lib/debts/schedule";
import { cardSetAside, cardStatus } from "@/lib/credit-card/schedule";
import {
  compareDates,
  formatIsoDate,
  parseIsoDate,
  todayInTimeZone,
  type CalendarDate,
} from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { dayLabel, onDayLabel } from "@/lib/movements/format";
import { getMovements, getReconciliationBalance, openApp } from "@/lib/movements/data";
import { getPayOverview } from "@/lib/pay-periods/data";
import { getPeriodSpending } from "@/lib/pay-periods/spending-data";
import { inDaysLabel, QUINCENA_PATH } from "@/lib/pay-periods/summary";
import { pocketProgress } from "@/lib/pockets/fixed";
import { POCKET_NOUNS, POCKET_PATHS } from "@/lib/pockets/pockets";
import { cn } from "@/lib/utils";

/**
 * Inicio: cuánto tienes (la cifra principal, con el color de cómo vas), cuánto puedes gastar hoy,
 * los próximos pagos y los últimos movimientos.
 */
export default function HomePage() {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <Home />
    </Suspense>
  );
}

async function Home() {
  const { user, db } = await openApp();
  await settleCard(db, user.timeZone);
  await settleDebts(db, user.timeZone);
  // Lo que hay de verdad en cada lado, incluida la plata apartada en los bolsillos.
  const [account, cash, recent, pay, card, debts] = await Promise.all([
    getReconciliationBalance(db, "account"),
    getReconciliationBalance(db, "cash"),
    getMovements(db, undefined, 5),
    getPayOverview(db, user),
    getCardData(db, user.timeZone),
    getDebtsData(db, user.timeZone),
  ]);
  const spending = pay.period
    ? await getPeriodSpending(db, user, pay.period.id, formatIsoDate(pay.today), card, debts)
    : null;
  const debtsNext = debts.flatMap((debt) => {
    const next = debtStatus(debt, pay.today).next;
    return next ? [{ debt, next }] : [];
  });
  const cardNext = card ? cardStatus(card, pay.today).next : null;
  const state = spending ? SPENDING_STATE[spending.status] : null;
  const money = (amount: number) => formatMoney(amount, { currency: user.currency });
  const pockets = [
    { kind: "account", label: "En la cuenta", amount: account },
    { kind: "cash", label: "En efectivo", amount: cash },
  ] as const;
  // Un bolsillo puede quedar en negativo: se avisa, pero no se bloquea.
  const negative = pockets.filter((pocket) => pocket.amount < 0);
  const nextOn = onDayLabel(formatIsoDate(pay.next.date), pay.today);

  return (
    <Screen>
      <div className="flex flex-col gap-3 text-[15px] leading-[1.35]">
        <AppHeader name={user.name} title="Inicio" />

        <section
          className={cn(
            "flex flex-col gap-[18px] rounded-[28px] border px-5 pt-[22px] pb-5",
            state?.card ?? "border-transparent bg-card",
          )}
        >
          <div className="flex flex-col gap-1.5">
            <p className={state?.text ?? "text-muted-foreground"}>Hola, {user.name}. Tienes</p>
            <p className="font-display text-[clamp(40px,13.3vw,52px)] leading-none font-bold tracking-[-0.03em] tabular-nums">
              {money(account + cash)}
            </p>
            {spending && state && (
              <p className={cn("mt-1 text-sm", state.text)}>
                <span className={cn("font-semibold", state.strong)}>
                  {state.title}
                  {spending.available < 0 && ` por ${money(-spending.available)}`}
                </span>{" "}
                · día {spending.day} de {spending.periodDays}
              </p>
            )}
          </div>
          <ul className="grid grid-cols-2 gap-2.5">
            {pockets.map((pocket) => (
              <li key={pocket.kind} className="min-w-0">
                {/* Cada uno abre su pantalla, con su saldo, sus movimientos y el cuadre. */}
                <Link
                  href={POCKET_PATHS[pocket.kind]}
                  className="flex min-w-0 flex-col gap-0.5 rounded-[16px] bg-white/7 px-3.5 py-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-white/12"
                >
                  <span className={cn("text-[13px]", state?.text ?? "text-muted-foreground")}>
                    {pocket.label}
                  </span>
                  <span
                    className={cn(
                      "text-[17px] font-semibold tabular-nums",
                      pocket.amount < 0 && "text-gasto",
                    )}
                  >
                    {money(pocket.amount)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {negative.length > 0 && (
            <p className={cn("text-sm", state?.text ?? "text-muted-foreground")}>
              <span className="font-semibold text-gasto">
                {negative.length > 1
                  ? "Tu cuenta y tu efectivo están en negativo."
                  : `${capitalize(POCKET_NOUNS[negative[0].kind].your)} está en negativo.`}
              </span>{" "}
              Seguro falta registrar algo; tócalo para cuadrarlo.
            </p>
          )}
        </section>

        {spending && (
          <AvailableToday
            spending={spending}
            nextPay={
              pay.next.days < 0
                ? ["Esperábamos tu pago", nextOn]
                : pay.next.days === 0
                  ? ["Te pagan hoy"]
                  : [`Te pagan ${nextOn},`, inDaysLabel(pay.next.days)]
            }
            money={money}
          />
        )}

        <Suspense fallback={<InsightCardFallback />}>
          <InsightCard />
        </Suspense>

        {pay.period && (
          <Suspense fallback={null}>
            <AntNotice startsOn={pay.period.started_on} />
          </Suspense>
        )}

        {/* Antes del primer pago, o desde PAY_WINDOW_DAYS antes del siguiente. */}
        {(!pay.period || pay.next.open) && (
          <section className="flex flex-col gap-3 rounded-[28px] bg-card p-5">
            <h2 className="font-display text-lg font-semibold">¿Ya te pagaron?</h2>
            <p className="-mt-1.5 text-muted-foreground">
              {pay.period
                ? "Cuando te llegue, regístralo."
                : `Regístralo para empezar a apartar. Lo esperamos ${nextOn}${pay.next.days > 0 ? `, ${inDaysLabel(pay.next.days)}` : ""}.`}
            </p>
            <Link
              href={`/me-pagaron?volver=${encodeURIComponent("/")}`}
              className={buttonVariants({ className: "w-full" })}
            >
              Me pagaron
            </Link>
          </section>
        )}

        {spending && (
          <Upcoming
            entries={[
              ...pay.items
                .filter((item) => item.paidAmount === null)
                .map((item) => ({
                  key: `${item.fixedExpenseId}:${item.dueOn}`,
                  name: item.name,
                  dueOn: item.dueOn,
                  total: item.total,
                  ...pocketProgress(item.balance, item.total),
                })),
              ...(cardNext
                ? [
                    {
                      key: "tarjeta",
                      name: "Tarjeta de crédito",
                      dueOn: formatIsoDate(cardNext.dueOn),
                      total: cardNext.amount,
                      ...cardSetAside(spending, cardNext.amount),
                    },
                  ]
                : []),
              ...debtsNext.map(({ debt, next }) => ({
                key: debt.id,
                name: debt.name,
                dueOn: formatIsoDate(next.dueOn),
                total: next.amount,
                ...cardSetAside(
                  { card: spending.debts, available: spending.available },
                  next.amount,
                ),
              })),
            ]}
            today={pay.today}
            money={money}
          />
        )}

        <section className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-3 px-1">
            <h2 className="font-display text-lg font-semibold">Últimos movimientos</h2>
            {recent.length > 0 && (
              <Link
                href="/movimientos"
                className="flex h-11 items-center rounded-full px-2 text-sm font-semibold text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                Ver todos
              </Link>
            )}
          </div>
          {recent.length > 0 ? (
            <MovementList
              movements={recent}
              today={todayInTimeZone(user.timeZone)}
              currency={user.currency}
              back="/"
            />
          ) : (
            <p className="rounded-[24px] bg-card p-5 text-muted-foreground">
              Todavía no has registrado movimientos. Toca el botón + para agregar el primero.
            </p>
          )}
        </section>
      </div>
    </Screen>
  );
}

type UpcomingEntry = {
  key: string;
  name: string;
  dueOn: string;
  total: number;
  ready: boolean;
  missing: number;
};

/**
 * «Lo que viene»: los gastos fijos que faltan por pagar y el pago de la tarjeta, con si ya está
 * apartada su plata. Toda la tarjeta abre la quincena, donde están los bolsillos.
 */
function Upcoming({
  entries,
  today,
  money,
}: {
  entries: UpcomingEntry[];
  today: CalendarDate;
  money: (amount: number) => string;
}) {
  const sorted = entries.toSorted((a, b) => a.dueOn.localeCompare(b.dueOn));

  return (
    <Link
      href={QUINCENA_PATH}
      className="flex flex-col gap-3.5 rounded-[28px] bg-card p-5 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-secondary"
    >
      <h2 className="font-display text-lg font-semibold">Lo que viene</h2>
      {sorted.length === 0 && (
        <p className="text-muted-foreground">No te falta pagar ningún gasto fijo.</p>
      )}
      {sorted.slice(0, 3).map((item) => {
        const overdue = compareDates(parseIsoDate(item.dueOn)!, today) < 0;
        const when = dayLabel(item.dueOn, today).toLowerCase();
        return (
          <div key={item.key} className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="truncate">{item.name}</span>
              <span className="flex flex-wrap items-center gap-x-[7px] text-[13px] text-muted-foreground">
                <span className={cn(overdue && "text-gasto")}>
                  {overdue ? `venció ${when}` : when}
                </span>
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-1.5 rounded-full",
                    item.ready ? "bg-apartado" : "bg-muted-foreground",
                  )}
                />
                {item.ready ? "ya apartado" : `faltan ${money(item.missing)}`}
              </span>
            </div>
            <span className="shrink-0 font-semibold tabular-nums">{money(item.total)}</span>
          </div>
        );
      })}
    </Link>
  );
}

function capitalize(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
