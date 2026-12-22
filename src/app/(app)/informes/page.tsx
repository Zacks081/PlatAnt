import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";

import { AppHeader } from "@/components/app/app-header";
import { Screen, ScreenFallback } from "@/components/onboarding/screen";
import {
  AntsCard,
  CategoryBars,
  ClosingCard,
  FlowsCard,
  StateCard,
  ViewSwitch,
} from "@/components/reports/report-cards";
import { SPENDING_STATE } from "@/components/pay-periods/spending-cards";
import { buttonVariants } from "@/components/ui/button";
import type { CurrentUser } from "@/lib/auth/session";
import { addMonths, parseYearMonth, todayInTimeZone, type YearMonth } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { openApp, type Db } from "@/lib/movements/data";
import { getMonthReport, getPeriodReport } from "@/lib/reports/data";
import { monthReportPath, periodReportPath, REPORTS_PATH } from "@/lib/reports/paths";
import { monthName, rangeLabel, shortDay } from "@/lib/reports/reports";

export const metadata: Metadata = { title: "Informes" };

type Props = Pick<PageProps<"/informes">, "searchParams">;

/** Informes: en qué se fue la plata, por quincena o por mes, y los gastos hormiga. */
export default function ReportsPage({ searchParams }: Props) {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <Reports searchParams={searchParams} />
    </Suspense>
  );
}

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

async function Reports({ searchParams }: Props) {
  const params = await searchParams;
  const { user, db } = await openApp();
  const today = todayInTimeZone(user.timeZone);
  const thisMonth = { year: today.year, month: today.month };
  const money = (amount: number) => formatMoney(amount, { currency: user.currency });
  const monthParam = one(params.mes);
  const periodParam = one(params.quincena);

  let content;
  if (monthParam !== undefined) {
    const month = parseYearMonth(monthParam);
    if (!month || month.year * 12 + month.month > thisMonth.year * 12 + thisMonth.month) notFound();
    content = await MonthView({ db, user, month, money });
  } else {
    if (periodParam !== undefined && !z.uuid().safeParse(periodParam).success) notFound();
    content = await PeriodView({ db, user, periodId: periodParam, money });
  }

  return (
    <Screen>
      <div className="flex flex-col gap-3 text-[15px] leading-[1.35]">
        <AppHeader name={user.name} title="Informes" />
        <ViewSwitch
          monthly={monthParam !== undefined}
          periodHref={REPORTS_PATH}
          monthHref={monthReportPath(thisMonth)}
        />
        {content}
      </div>
    </Screen>
  );
}

type ViewProps = { db: Db; user: CurrentUser; money: (amount: number) => string };

const CLOSED_TITLES = { good: "Cerraste bien", regular: "Cerraste justo", bad: "Te faltaron" };

async function PeriodView({ db, user, periodId, money }: ViewProps & { periodId?: string }) {
  const report = await getPeriodReport(db, user, periodId);
  if (!report) {
    if (periodId) notFound();
    return (
      <section className="flex flex-col gap-3 rounded-[28px] bg-card p-5">
        <h2 className="font-display text-lg font-semibold">Aún no hay quincenas</h2>
        <p className="text-muted-foreground">
          Cuando registres tu primer pago, aquí verás en qué se va la plata de cada quincena.
          Mientras tanto, mira el mes.
        </p>
        <Link
          href={`/me-pagaron?volver=${encodeURIComponent(REPORTS_PATH)}`}
          className={buttonVariants()}
        >
          Me pagaron
        </Link>
      </section>
    );
  }

  const { spending, period } = report;
  const year = todayInTimeZone(user.timeZone).year;
  const closed = report.newerId !== null;
  const status = spending.status;
  const statusText = closed
    ? status === "bad"
      ? `${CLOSED_TITLES.bad} ${money(-spending.available)}`
      : CLOSED_TITLES[status]
    : `${SPENDING_STATE[status].title}${spending.available < 0 ? ` por ${money(-spending.available)}` : ""}`;
  const detail = closed
    ? spending.available >= 0
      ? `te quedaron ${money(spending.available)} libres`
      : null
    : `día ${spending.day} de ${spending.periodDays}`;
  const range = rangeLabel(period.startsOn, period.endsOn, year);
  const label = ["Esta quincena", "Quincena anterior"][report.index] ?? "Quincena cerrada";

  return (
    <>
      <StateCard
        status={status}
        label={label}
        olderHref={report.olderId ? periodReportPath(report.olderId) : null}
        newerHref={report.newerId ? periodReportPath(report.newerId) : null}
        title={`${range} ${closed ? "gastaste" : "has gastado"}`}
        amount={money(report.total)}
        statusText={statusText}
        detail={detail}
        compare={
          <>
            {report.cardTotal > 0 && (
              <span className="block">
                Incluye {money(report.cardTotal)} con tarjeta, que Inicio cuenta cuando la pagas.
              </span>
            )}
            {comparison(
              report.total,
              report.previousTotal,
              closed,
              "la quincena anterior",
              "La quincena pasada",
              money,
            )}
          </>
        }
      />
      {report.closing && <ClosingCard closing={report.closing} money={money} />}
      <CategoryBars
        rows={report.categories}
        unrecorded={report.flows.unrecordedOut}
        money={money}
        empty="Todavía no hay gastos en esta quincena."
      />
      <FlowsCard
        flows={report.flows}
        incomeNote={`Tu pago del ${shortDay(period.startsOn, year)} y otros ingresos`}
        money={money}
      />
      <AntsCard
        ants={report.ants}
        intro={closed ? "en esa quincena" : "esta quincena"}
        threshold={report.threshold}
        money={money}
      />
    </>
  );
}

async function MonthView({ db, user, month, money }: ViewProps & { month: YearMonth }) {
  const report = await getMonthReport(db, user, month);
  const year = todayInTimeZone(user.timeZone).year;
  const name = monthName(month, year);
  const spending = report.spending;
  const status = spending?.status ?? null;
  const statusText = !spending
    ? null
    : report.current
      ? `${SPENDING_STATE[spending.status].title}${spending.available < 0 ? ` por ${money(-spending.available)}` : ""}`
      : spending.status === "bad"
        ? `${CLOSED_TITLES.bad} ${money(-spending.available)}`
        : CLOSED_TITLES[spending.status];
  const detail = report.stateFrom
    ? `${report.current ? "en" : "así cerraste"} la quincena del ${shortDay(report.stateFrom, year)}`
    : null;
  const previousName = monthName(addMonths(month, -1), year);

  return (
    <>
      <StateCard
        status={status}
        label={capitalize(name)}
        olderHref={report.hasOlder ? monthReportPath(addMonths(month, -1)) : null}
        newerHref={report.hasNewer ? monthReportPath(addMonths(month, 1)) : null}
        title={`En ${name} ${report.current ? "has gastado" : "gastaste"}`}
        amount={money(report.total)}
        statusText={statusText}
        detail={detail}
        compare={
          <>
            {report.cardTotal > 0 && (
              <span className="block">Incluye {money(report.cardTotal)} con tarjeta.</span>
            )}
            {comparison(
              report.total,
              report.previousTotal,
              !report.current,
              previousName,
              `En ${previousName}`,
              money,
            )}
          </>
        }
      />
      <CategoryBars
        rows={report.categories}
        unrecorded={report.flows.unrecordedOut}
        money={money}
        empty={`No hay gastos registrados en ${name}.`}
      />
      <FlowsCard flows={report.flows} incomeNote="Pagos y otros ingresos" money={money} />
      <AntsCard
        ants={report.ants}
        intro={report.current ? "este mes" : `en ${name}`}
        threshold={report.threshold}
        money={money}
      />
    </>
  );
}

/**
 * Contra el período anterior: «La quincena pasada, a esta altura, llevabas $X» mientras el
 * período sigue abierto, o cuánto más o menos se gastó si ya cerró.
 */
function comparison(
  total: number,
  previous: number | null,
  closed: boolean,
  previousName: string,
  previousSubject: string,
  money: (amount: number) => string,
) {
  if (previous === null) return null;
  if (!closed)
    return (
      <span className="block">
        {previousSubject}, a esta altura, llevabas{" "}
        <b className="text-foreground">{money(previous)}</b>.
      </span>
    );
  const difference = total - previous;
  return (
    <span className="block">
      {difference === 0 ? (
        `Gastaste lo mismo que en ${previousName}.`
      ) : (
        <>
          Gastaste <b className="text-foreground">{money(Math.abs(difference))}</b>{" "}
          {difference > 0 ? "más" : "menos"} que en {previousName}.
        </>
      )}
    </span>
  );
}

function capitalize(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
