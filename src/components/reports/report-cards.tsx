import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { SPENDING_STATE } from "@/components/pay-periods/spending-cards";
import type { ClosingBreakdown, AntSummary } from "@/lib/reports/reports";
import { cn } from "@/lib/utils";

/** Piezas de Informes. Se pintan en el servidor: no tienen estado. */

type Money = (amount: number) => string;
const focusRing = "outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

/** Quincena o mes: cada opción es un enlace, y la elegida se marca como la página actual. */
export function ViewSwitch({
  monthly,
  periodHref,
  monthHref,
}: {
  monthly: boolean;
  periodHref: string;
  monthHref: string;
}) {
  const option = (label: string, href: string, active: boolean) => (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex h-11 items-center justify-center rounded-full text-sm",
        active ? "bg-foreground font-semibold text-background" : "font-medium",
        focusRing,
      )}
    >
      {label}
    </Link>
  );
  return (
    <nav aria-label="Ver por" className="grid grid-cols-2 rounded-full bg-secondary">
      {option("Quincena", periodHref, !monthly)}
      {option("Mes", monthHref, monthly)}
    </nav>
  );
}

type Status = keyof typeof SPENDING_STATE;

/**
 * La tarjeta principal: lo gastado en el período, con el color y la línea del estado de la
 * quincena (el mismo de Inicio). Las flechas pasan al período anterior o al siguiente.
 */
export function StateCard({
  status,
  label,
  olderHref,
  newerHref,
  title,
  amount,
  statusText,
  detail,
  compare,
}: {
  status: Status | null;
  label: string;
  olderHref: string | null;
  newerHref: string | null;
  title: string;
  amount: string;
  statusText: string | null;
  detail: string | null;
  compare: ReactNode;
}) {
  const state = status ? SPENDING_STATE[status] : null;
  const soft = state?.text ?? "text-muted-foreground";
  const arrow = (href: string | null, older: boolean) => {
    const Icon = older ? ChevronLeft : ChevronRight;
    const name = older ? "Ver el período anterior" : "Ver el período siguiente";
    return href ? (
      <Link
        href={href}
        aria-label={name}
        className={cn("flex size-11 items-center justify-center rounded-full", soft, focusRing)}
      >
        <Icon aria-hidden="true" className="size-5" />
      </Link>
    ) : (
      <span
        aria-hidden="true"
        className={cn("flex size-11 items-center justify-center opacity-30", soft)}
      >
        <Icon className="size-5" />
      </span>
    );
  };

  return (
    <section
      className={cn(
        "flex flex-col gap-1 rounded-[28px] border px-2 pt-2.5 pb-[18px]",
        state?.card ?? "border-transparent bg-card",
      )}
    >
      <div className="flex items-center justify-between">
        {arrow(olderHref, true)}
        <h2 className={cn("text-sm font-semibold", soft)}>{label}</h2>
        {arrow(newerHref, false)}
      </div>
      <div className="flex flex-col gap-1 px-3">
        <p className={soft}>{title}</p>
        <p className="font-display text-[clamp(38px,12vw,46px)] leading-[1.05] font-bold tracking-[-0.03em] tabular-nums">
          {amount}
        </p>
        {statusText && state && (
          <p className={cn("mt-0.5 text-sm", soft)}>
            <span className={cn("font-semibold", state.strong)}>{statusText}</span>
            {detail && ` · ${detail}`}
          </p>
        )}
        {compare && (
          <p
            className={cn(
              "mt-2.5 border-t pt-2.5 text-sm",
              soft,
              state ? "border-current/20" : "border-border",
            )}
          >
            {compare}
          </p>
        )}
      </div>
    </section>
  );
}

export function ReportCard({
  title,
  children,
  className,
}: {
  title: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("flex flex-col gap-3 rounded-[28px] bg-card px-5 py-[18px]", className)}>
      <h2 className="font-display text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

export type CategoryRow = {
  id: string | null;
  name: string;
  amount: number;
  card: number;
  planned?: number | null;
  remainder?: number | null;
};

/**
 * En qué se fue la plata, por categoría. Las barras van en un tono neutro: una categoría no es
 * buena ni mala por sí sola. El tope, si lo hay, va en texto debajo.
 */
export function CategoryBars({
  rows,
  unrecorded,
  money,
  empty,
}: {
  rows: readonly CategoryRow[];
  unrecorded: number;
  money: Money;
  empty: string;
}) {
  const max = Math.max(1, unrecorded, ...rows.map((row) => row.amount));
  const bar = (amount: number) => (
    <div aria-hidden="true" className="h-1.5 rounded-full bg-border">
      <div
        className="h-1.5 rounded-full bg-foreground/80"
        style={{ width: `${Math.max(1, (amount / max) * 100)}%` }}
      />
    </div>
  );

  return (
    <ReportCard title="En qué se fue">
      {rows.length === 0 && unrecorded === 0 && <p className="text-muted-foreground">{empty}</p>}
      <ul className="flex flex-col gap-3">
        {rows.map((row) => {
          const notes = [
            row.planned != null &&
              (row.remainder != null && row.remainder < 0
                ? `presupuesto ${money(row.planned)} · te pasaste por ${money(-row.remainder)}`
                : `presupuesto ${money(row.planned)} · te quedan ${money(row.remainder ?? 0)}`),
            row.card > 0 && `${money(row.card)} con tarjeta`,
          ].filter(Boolean);
          return (
            <li key={row.id ?? "none"} className="flex flex-col gap-1.5">
              <div className="flex justify-between gap-3">
                <span className="min-w-0 break-words">{row.name}</span>
                <span className="shrink-0 font-semibold tabular-nums">{money(row.amount)}</span>
              </div>
              {bar(row.amount)}
              {notes.length > 0 && (
                <p className="text-[13px] text-muted-foreground tabular-nums">
                  {notes.join(" · ")}
                </p>
              )}
            </li>
          );
        })}
        {unrecorded > 0 && (
          <li className="flex flex-col gap-1.5">
            <div className="flex justify-between gap-3">
              <span>
                Sin registrar <span className="text-[13px] text-muted-foreground">del cuadre</span>
              </span>
              <span className="shrink-0 font-semibold tabular-nums">{money(unrecorded)}</span>
            </div>
            {bar(unrecorded)}
          </li>
        )}
      </ul>
    </ReportCard>
  );
}

function Line({
  label,
  note,
  value,
  tone,
  divided,
}: {
  label: string;
  note?: string;
  value: string;
  tone?: "libre" | "gasto" | "apartado";
  /** Con una línea encima, para separar grupos. */
  divided?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex items-baseline justify-between gap-3",
        divided && "border-t border-border pt-3",
      )}
    >
      <dt className="flex min-w-0 flex-col gap-px">
        <span>{label}</span>
        {note && <span className="text-[13px] text-muted-foreground">{note}</span>}
      </dt>
      <dd
        className={cn(
          "shrink-0 font-semibold tabular-nums",
          tone === "libre" && "text-libre",
          tone === "gasto" && "text-gasto",
          tone === "apartado" && "text-apartado",
        )}
      >
        {value}
      </dd>
    </div>
  );
}

/** Lo que entró y salió. Un avance es plata prestada: va aparte y no suma como ingreso. */
export function FlowsCard({
  flows,
  incomeNote,
  money,
}: {
  flows: {
    income: number;
    outflow: number;
    borrowed: number;
    fees: number;
    unrecordedIn: number;
  };
  incomeNote: string;
  money: Money;
}) {
  const extras = [
    flows.unrecordedIn > 0 && "unrecorded",
    flows.borrowed > 0 && "borrowed",
    flows.fees > 0 && "fees",
  ].filter(Boolean);
  return (
    <ReportCard title="Entró y salió">
      <dl className="flex flex-col gap-3">
        <Line label="Entró" note={incomeNote} value={money(flows.income)} tone="libre" />
        <Line
          label="Salió"
          note="Gastos, gastos fijos y pagos de tarjeta y deudas"
          value={money(flows.outflow)}
          tone="gasto"
        />
        {flows.unrecordedIn > 0 && (
          <Line
            label="Entró sin registrar"
            note="Del cuadre"
            value={money(flows.unrecordedIn)}
            divided={extras[0] === "unrecorded"}
          />
        )}
        {flows.borrowed > 0 && (
          <Line
            divided={extras[0] === "borrowed"}
            label="Plata prestada"
            note="Avance de la tarjeta: no cuenta como ingreso"
            value={money(flows.borrowed)}
          />
        )}
        {flows.fees > 0 && (
          <Line
            label="Intereses y cargos"
            value={money(flows.fees)}
            tone="gasto"
            divided={extras[0] === "fees"}
          />
        )}
      </dl>
    </ReportCard>
  );
}

/** Gastos hormiga: cuánto suman, cuántas veces y en qué categorías. */
export function AntsCard({
  ants,
  intro,
  threshold,
  money,
}: {
  ants: AntSummary;
  intro: string;
  threshold: number;
  money: Money;
}) {
  return (
    <ReportCard title="Gastos hormiga" className="gap-2">
      {ants.total === 0 ? (
        <p className="text-sm text-muted-foreground">
          No hay compras de hasta {money(threshold)} que se repitan. Bien ahí.
        </p>
      ) : (
        <>
          <p className="mb-1 text-sm text-muted-foreground">
            Suman <span className="font-semibold text-foreground">{money(ants.total)}</span> {intro}
            : compras de hasta {money(threshold)} que se repiten.
          </p>
          <ul className="flex flex-col gap-2">
            {ants.categories.map((row) => (
              <li key={row.id ?? "none"} className="flex items-baseline gap-2.5">
                <span className="min-w-0 flex-1 break-words">{row.name}</span>
                <span className="shrink-0 text-[13px] text-muted-foreground">
                  {row.count === 1 ? "1 vez" : `${row.count} veces`}
                </span>
                <span className="w-[76px] shrink-0 text-right font-semibold tabular-nums">
                  {money(row.amount)}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </ReportCard>
  );
}

/**
 * Cómo terminó una quincena cerrada: cuenta, efectivo, bolsillos y metas. La suma es el saldo
 * final, el mismo «Tienes» que mostraba Inicio ese día.
 */
export function ClosingCard({ closing, money }: { closing: ClosingBreakdown; money: Money }) {
  return (
    <ReportCard title="Cómo terminaste">
      <dl className="flex flex-col gap-3">
        <Line label="En la cuenta" value={money(closing.account)} />
        <Line label="En efectivo" value={money(closing.cash)} />
        {closing.pockets.map((pocket, index) => (
          <Line
            key={`${index}-${pocket.name}`}
            label={`Bolsillo ${pocket.name}`}
            value={money(pocket.balance)}
            tone="apartado"
          />
        ))}
        {closing.goals.map((goal, index) => (
          <Line
            key={`${index}-${goal.name}`}
            divided={index === 0}
            label={`Meta ${goal.name}`}
            note={
              goal.contributed > 0
                ? `Aportaste ${money(goal.contributed)} en la quincena`
                : goal.contributed < 0
                  ? `Sacaste ${money(-goal.contributed)} en la quincena`
                  : "Sin aportes en la quincena"
            }
            value={money(goal.balance)}
            tone="libre"
          />
        ))}
        <div className="flex items-baseline justify-between gap-3 border-t border-border pt-3">
          <dt className="font-semibold">Saldo final</dt>
          <dd className="font-display text-[22px] font-bold tabular-nums">
            {money(closing.total)}
          </dd>
        </div>
      </dl>
    </ReportCard>
  );
}
