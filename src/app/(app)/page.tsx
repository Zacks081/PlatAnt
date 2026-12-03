import { ChevronRight, Settings } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import { MovementList } from "@/components/movements/movement-list";
import { AvailableToday, SPENDING_STATE } from "@/components/pay-periods/spending-cards";
import { Screen, ScreenFallback } from "@/components/onboarding/screen";
import { Wordmark } from "@/components/wordmark";
import { buttonVariants } from "@/components/ui/button";
import {
  compareDates,
  formatIsoDate,
  parseIsoDate,
  todayInTimeZone,
  type CalendarDate,
} from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { dayLabel, onDayLabel } from "@/lib/movements/format";
import { getBalances, getMovements, openApp } from "@/lib/movements/data";
import { SETTINGS_PATH } from "@/lib/onboarding/steps";
import { getPayOverview, type FixedExpenseItem } from "@/lib/pay-periods/data";
import { getPeriodSpending } from "@/lib/pay-periods/spending-data";
import { inDaysLabel, PERIOD_WORDS, QUINCENA_PATH } from "@/lib/pay-periods/summary";
import { fixedPocketPath, pocketProgress } from "@/lib/pockets/fixed";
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
  const [balances, recent, pay] = await Promise.all([
    getBalances(db),
    getMovements(db, undefined, 5),
    getPayOverview(db, user),
  ]);
  const spending = pay.period
    ? await getPeriodSpending(db, pay.period.id, formatIsoDate(pay.today))
    : null;
  const state = spending ? SPENDING_STATE[spending.status] : null;
  const money = (amount: number) => formatMoney(amount, { currency: user.currency });
  const pockets = [
    { kind: "account", label: "Cuenta", amount: balances.account },
    { kind: "cash", label: "Efectivo", amount: balances.cash },
  ] as const;
  // Un bolsillo puede quedar en negativo: se avisa, pero no se bloquea.
  const negative = pockets.filter((pocket) => pocket.amount < 0);
  // Cuenta, efectivo y la plata de los bolsillos de los gastos fijos, que se ven en la quincena.
  const tiles = [
    ...pockets.map((pocket) => ({ ...pocket, href: POCKET_PATHS[pocket.kind] })),
    { kind: "pockets", label: "Bolsillos", amount: balances.pockets, href: QUINCENA_PATH },
  ];
  const nextOn = onDayLabel(formatIsoDate(pay.next.date), pay.today);

  return (
    <Screen>
      <header className="flex min-h-11 items-center justify-between gap-3 pl-1">
        <Wordmark className="text-xl" />
        <Link
          href={SETTINGS_PATH}
          aria-label="Ajustes"
          className="flex size-11 items-center justify-center rounded-full bg-secondary text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <Settings aria-hidden="true" className="size-5" />
        </Link>
      </header>

      <section
        className={cn(
          "flex flex-col gap-1 rounded-[28px] border p-5",
          state?.card ?? "border-transparent bg-card",
        )}
      >
        <p className={state?.text ?? "text-muted-foreground"}>Hola, {user.name}. Tienes</p>
        <p className="font-display text-[clamp(40px,13vw,52px)] leading-[1.05] font-bold tracking-[-0.03em] tabular-nums">
          {money(balances.total)}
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
        {/* Cuenta y efectivo lado a lado; los bolsillos debajo, a lo ancho, para que las cifras
            quepan completas en un celular angosto. */}
        <ul className="mt-3.5 grid grid-cols-2 gap-2.5">
          {tiles.map((pocket) => (
            <li
              key={pocket.kind}
              className={cn("min-w-0", pocket.kind === "pockets" && "col-span-2")}
            >
              {/* Cada bolsillo abre su pantalla, con su saldo, sus movimientos y el cuadre. */}
              <Link
                href={pocket.href}
                className="flex min-w-0 flex-col gap-0.5 rounded-[12px] bg-foreground/7 px-3.5 py-2.5 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-foreground/12"
              >
                <span
                  className={cn(
                    "flex items-center gap-0.5 text-[13px]",
                    state?.text ?? "text-muted-foreground",
                  )}
                >
                  {pocket.label}
                  <ChevronRight aria-hidden="true" className="size-3.5" />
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
          <p className={cn("mt-2 text-sm", state?.text ?? "text-muted-foreground")}>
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
              ? `Esperábamos tu pago ${nextOn}`
              : `Te pagan ${nextOn}${pay.next.days > 0 ? `, ${inDaysLabel(pay.next.days)}` : ""}`
          }
          money={money}
        />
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

      {pay.period && (
        <Upcoming
          items={pay.items}
          today={pay.today}
          money={money}
          periodTitle={PERIOD_WORDS[user.payFrequency].title}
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
    </Screen>
  );
}

/** «Lo que viene»: los gastos fijos que faltan por pagar y si ya está apartada su plata. */
function Upcoming({
  items,
  today,
  money,
  periodTitle,
}: {
  items: FixedExpenseItem[];
  today: CalendarDate;
  money: (amount: number) => string;
  periodTitle: string;
}) {
  const pending = items.filter((item) => item.paidAmount === null);

  return (
    <section className="flex flex-col gap-1 rounded-[28px] bg-card px-5 pt-3 pb-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display text-lg font-semibold">Lo que viene</h2>
        <Link
          href={QUINCENA_PATH}
          className="-mr-2 flex h-11 items-center rounded-full px-2 text-sm font-semibold text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {periodTitle}
        </Link>
      </div>
      {pending.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {pending.slice(0, 3).map((item) => {
            const overdue = compareDates(parseIsoDate(item.dueOn)!, today) < 0;
            const { ready, missing } = pocketProgress(item.balance, item.total);
            return (
              <li key={`${item.fixedExpenseId}:${item.dueOn}`}>
                <Link
                  href={item.hasPocket ? fixedPocketPath(item.fixedExpenseId) : QUINCENA_PATH}
                  className="-mx-2 flex min-h-11 items-center justify-between gap-3 rounded-[12px] px-2 py-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-secondary"
                >
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate">{item.name}</span>
                    <span className="flex flex-wrap items-center gap-x-1.5 text-[13px] text-muted-foreground">
                      <span className={cn(overdue && "text-gasto")}>
                        {overdue ? "Venció " : ""}
                        {overdue ? onDayLabel(item.dueOn, today) : dayLabel(item.dueOn, today)}
                      </span>
                      <span
                        aria-hidden="true"
                        className={cn(
                          "size-1.5 rounded-full",
                          ready ? "bg-apartado" : "bg-muted-foreground",
                        )}
                      />
                      {ready ? "ya apartado" : `faltan ${money(missing)}`}
                    </span>
                  </span>
                  <span className="shrink-0 font-semibold tabular-nums">{money(item.total)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="pb-1 text-muted-foreground">No te falta pagar ningún gasto fijo.</p>
      )}
    </section>
  );
}

function capitalize(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
