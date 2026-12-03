import { ChevronRight, Settings } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import { MovementList } from "@/components/movements/movement-list";
import {
  AvailableToday,
  BudgetPreview,
  SPENDING_STATE,
} from "@/components/pay-periods/spending-cards";
import { Screen, ScreenFallback } from "@/components/onboarding/screen";
import { Wordmark } from "@/components/wordmark";
import { buttonVariants } from "@/components/ui/button";
import { formatIsoDate, todayInTimeZone } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { onDayLabel } from "@/lib/movements/format";
import { getBalances, getMovements, openApp } from "@/lib/movements/data";
import { SETTINGS_PATH } from "@/lib/onboarding/steps";
import { getPayOverview } from "@/lib/pay-periods/data";
import { getPeriodSpending } from "@/lib/pay-periods/spending-data";
import {
  inDaysLabel,
  paidCountLabel,
  PERIOD_WORDS,
  QUINCENA_PATH,
} from "@/lib/pay-periods/summary";
import { POCKET_NOUNS, POCKET_PATHS } from "@/lib/pockets/pockets";
import { cn } from "@/lib/utils";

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
  const beforeFirstPay = !pay.period;
  const spending = pay.period
    ? await getPeriodSpending(db, pay.period.id, formatIsoDate(pay.today))
    : null;
  const balance = beforeFirstPay ? balances.account + balances.cash : spending?.available;
  const visual = spending ? SPENDING_STATE[spending.status] : null;
  const money = (amount: number) => formatMoney(amount, { currency: user.currency });
  const pockets = [
    { kind: "account", label: "Cuenta", amount: balances.account },
    { kind: "cash", label: "Efectivo", amount: balances.cash },
  ] as const;
  // Un bolsillo puede quedar en negativo: se avisa, pero no se bloquea.
  const negative = pockets.filter((pocket) => pocket.amount < 0);
  const tiles = [
    ...pockets.map((pocket) => ({ ...pocket, href: POCKET_PATHS[pocket.kind] })),
    { kind: "pockets", label: "Bolsillos", amount: null, href: QUINCENA_PATH },
  ];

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
          visual?.style ?? "border-transparent bg-card",
        )}
      >
        <p className="text-muted-foreground">
          {beforeFirstPay ? "Saldo en cuenta y efectivo" : "Lo que tienes para usar"}
        </p>
        <p className="break-words font-display text-[clamp(36px,12vw,52px)] leading-[1.05] font-bold tracking-[-0.03em] tabular-nums">
          {balance === undefined ? "—" : money(balance)}
        </p>
        {visual ? (
          <p className="mt-1 text-sm text-muted-foreground">
            <strong className={visual.color}>{visual.title}.</strong>{" "}
            {spending?.status === "bad"
              ? "Tus compromisos superan la plata que tienes."
              : spending?.available === 0
                ? "Ya se acabó el libre de esta quincena."
                : spending?.status === "regular"
                  ? "Vas gastando más rápido de lo previsto."
                  : "Tu gasto va al ritmo de la quincena."}
          </p>
        ) : (
          <p className="mt-1 text-sm text-muted-foreground">
            {pay.period
              ? "El cálculo de la quincena estará disponible al actualizar la base."
              : "Al registrar tu primer pago, verás el disponible de la quincena."}
          </p>
        )}
        <ul
          className={cn(
            "mt-3.5 grid gap-1.5 border-t border-border pt-2.5",
            beforeFirstPay ? "grid-cols-2" : "grid-cols-3",
          )}
        >
          {tiles.map((pocket) => (
            <li
              key={pocket.kind}
              className={cn("min-w-0", beforeFirstPay && pocket.amount === null && "col-span-2")}
            >
              <Link
                href={pocket.href}
                className={cn(
                  "flex min-h-11 items-center justify-center rounded-lg text-sm font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-secondary",
                  beforeFirstPay && pocket.amount !== null && "flex-col",
                )}
              >
                <span className="flex items-center">
                  {pocket.label}
                  <ChevronRight aria-hidden="true" className="size-3.5 text-muted-foreground" />
                </span>
                {beforeFirstPay && pocket.amount !== null && (
                  <span
                    className={cn(
                      "max-w-full break-words font-display text-lg font-bold tabular-nums",
                      pocket.amount < 0 && "text-gasto",
                    )}
                  >
                    {money(pocket.amount)}
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
        {negative.length > 0 && (
          <p className="mt-2 text-sm text-muted-foreground">
            <span className="font-semibold text-gasto">
              {negative.length > 1
                ? "Tu cuenta y tu efectivo están en negativo."
                : `${capitalize(POCKET_NOUNS[negative[0].kind].your)} está en negativo.`}
            </span>{" "}
            Seguro falta registrar algo; tócalo para cuadrarlo.
          </p>
        )}
      </section>

      {spending && <AvailableToday spending={spending} money={money} />}
      {spending && <BudgetPreview spending={spending} money={money} />}

      <PayPeriodCards overview={pay} money={money} title={PERIOD_WORDS[user.payFrequency].title} />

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

/**
 * La quincena en Inicio. Cerca del próximo pago (desde PAY_WINDOW_DAYS antes) o antes del
 * primero, arriba aparece «¿Ya te pagaron?» con el botón para registrarlo; la tarjeta de la
 * quincena sigue debajo hasta que se registre el pago.
 */
function PayPeriodCards({
  overview: { today, period, pocketTotals, next },
  money,
  title,
}: {
  overview: Awaited<ReturnType<typeof getPayOverview>>;
  money: (amount: number) => string;
  title: string;
}) {
  const nextOn = onDayLabel(formatIsoDate(next.date), today);
  const when =
    next.days < 0
      ? `Lo esperábamos ${nextOn}.`
      : next.days === 0
        ? "Según tus días de pago, te pagan hoy."
        : `Te pagan ${nextOn}, ${inDaysLabel(next.days)}.`;

  return (
    <>
      {(!period || next.open) && (
        <section className="flex flex-col gap-3 rounded-[28px] bg-card p-5">
          <h2 className="font-display text-lg font-semibold">¿Ya te pagaron?</h2>
          <p className="-mt-1.5 text-muted-foreground">
            {!period
              ? `Regístralo para empezar a apartar. Lo esperamos ${nextOn}${next.days > 0 ? `, ${inDaysLabel(next.days)}` : ""}.`
              : `${when} Cuando te llegue, regístralo.`}
          </p>
          <Link
            href={`/me-pagaron?volver=${encodeURIComponent("/")}`}
            className={buttonVariants({ className: "w-full" })}
          >
            Me pagaron
          </Link>
        </section>
      )}

      {period && (
        <Link
          href={QUINCENA_PATH}
          className="flex flex-col gap-1 rounded-[28px] bg-card p-5 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-secondary"
        >
          <span className="flex items-center justify-between gap-3">
            <span className="font-display text-lg font-semibold">{title}</span>
            <ChevronRight aria-hidden="true" className="size-5 text-muted-foreground" />
          </span>
          <span className="text-muted-foreground">{when}</span>
          <span className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 border-t border-border pt-3">
            <span className="flex items-center gap-1.5">
              <span aria-hidden="true" className="size-2 rounded-full bg-apartado" />
              <span className="text-muted-foreground">En bolsillos</span>
              <span className="font-display font-bold tabular-nums">
                {money(pocketTotals.inPockets)}
              </span>
            </span>
            <span className="text-[13px] text-muted-foreground">
              · {paidCountLabel(pocketTotals.paidCount, pocketTotals.count)}
            </span>
          </span>
        </Link>
      )}
    </>
  );
}

function capitalize(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
