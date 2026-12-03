import Link from "next/link";

import { CategoryIcon } from "@/components/movements/category-icon";
import type { PeriodSpending } from "@/lib/pay-periods/spending";
import { cn } from "@/lib/utils";

type MoneyFormat = (value: number) => string;

export const SPENDING_STATE = {
  good: {
    title: "Vas a buen ritmo",
    style: "border-estado-bueno-borde bg-estado-bueno-fondo",
    color: "text-libre",
  },
  regular: {
    title: "Vas justo",
    style: "border-estado-regular-borde bg-estado-regular-fondo",
    color: "text-apartado",
  },
  bad: {
    title: "Te pasaste",
    style: "border-estado-malo-borde bg-estado-malo-fondo",
    color: "text-gasto",
  },
} as const;

export function AvailableToday({
  spending,
  money,
}: {
  spending: PeriodSpending;
  money: MoneyFormat;
}) {
  const segments = [
    { label: "Libre", amount: Math.max(0, spending.available), color: "bg-libre" },
    { label: "Apartado y por apartar", amount: spending.committed, color: "bg-apartado" },
    { label: "Gastado", amount: spending.spent, color: "bg-gasto" },
  ];
  const total = segments.reduce((sum, segment) => sum + segment.amount, 0);
  const breakdown: [string, number][] = [
    ["Apartado", spending.protected],
    ["Falta por apartar", spending.missing],
    ["Disponible", spending.available],
  ];
  if (spending.reconciled !== 0) breakdown.push(["Sin registrar", spending.reconciled]);

  return (
    <section className="rounded-[28px] bg-card p-5">
      <details>
        <summary className="cursor-pointer rounded-lg focus-visible:ring-3 focus-visible:ring-ring/50">
          <span className="font-semibold">
            {spending.overdue ? "Disponible mientras llega el pago" : "Hoy puedes gastar"}
          </span>
          <span
            className={cn(
              "mt-1 block font-display text-[34px] font-bold leading-none tabular-nums",
              spending.available > 0 ? "text-libre" : "text-gasto",
            )}
          >
            {money(spending.daily ?? Math.max(0, spending.available))}
          </span>
          <span className="mt-2 block text-sm text-muted-foreground">
            {spending.available < 0
              ? `Te faltan ${money(-spending.available)}.`
              : spending.overdue
                ? "El próximo pago está atrasado."
                : spending.remainingDays === 1
                  ? "Para lo que queda hasta el próximo pago."
                  : `Repartido entre ${spending.remainingDays} días, contando hoy.`}
          </span>
        </summary>
        <dl className="mt-3 grid gap-1.5 border-t border-border pt-3 text-sm">
          {breakdown.map(([label, value]) => (
            <div key={label} className="flex items-center justify-between gap-2">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="font-semibold tabular-nums">{money(value)}</dd>
            </div>
          ))}
        </dl>
      </details>
      <div aria-hidden="true" className="mt-4 flex h-2 overflow-hidden rounded-full bg-border">
        {segments.map(({ label, amount, color }) => (
          <span
            key={label}
            className={color}
            style={{ width: `${total ? (amount / total) * 100 : 0}%` }}
          />
        ))}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {segments.map(({ label, amount, color }) => (
          <li key={label} className="flex items-center gap-1.5">
            <span aria-hidden="true" className={cn("size-2 rounded-full", color)} />
            {label}{" "}
            <strong className="font-medium tabular-nums text-foreground">{money(amount)}</strong>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function BudgetLines({
  rows,
  money,
}: {
  rows: PeriodSpending["categories"];
  money: MoneyFormat;
}) {
  if (rows.length === 0) return null;

  return (
    <ul className="divide-y divide-border">
      {rows.map((row) => (
        <li key={row.category_id ?? "uncategorized"} className="flex flex-col gap-2 py-3">
          <div className="flex items-center gap-2.5">
            <CategoryIcon icon={row.icon} />
            <div className="min-w-0 flex-1">
              <p className="break-words font-semibold">{row.name}</p>
              <p className="text-xs tabular-nums text-muted-foreground">
                {money(row.spent)} gastado{row.planned !== null ? ` de ${money(row.planned)}` : ""}
              </p>
            </div>
            {row.remainder !== null && (
              <p
                className={cn(
                  "shrink-0 text-right text-sm font-semibold tabular-nums",
                  row.remainder < 0 && "text-gasto",
                )}
              >
                {money(Math.abs(row.remainder))}
                <span className="block text-xs font-normal">
                  {row.remainder < 0 ? "por encima" : "te queda"}
                </span>
              </p>
            )}
          </div>
          {row.planned !== null && (
            <div aria-hidden="true" className="flex h-1.5 overflow-hidden rounded-full bg-border">
              <span
                className={cn("rounded-full", row.spent > row.planned ? "bg-gasto" : "bg-libre")}
                style={{ width: `${Math.min(100, (row.spent / row.planned) * 100)}%` }}
              />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

export function BudgetPreview({
  spending,
  money,
}: {
  spending: PeriodSpending;
  money: MoneyFormat;
}) {
  const assigned = spending.categories.filter((row) => row.planned !== null);
  return (
    <section className="rounded-[28px] bg-card px-5 pt-4 pb-2">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display text-lg font-semibold">Presupuestos</h2>
        <Link
          href="/quincena#presupuestos"
          className="flex min-h-11 items-center rounded-lg text-sm font-semibold text-libre focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {assigned.length ? "Ver todos" : "Poner topes"}
        </Link>
      </div>
      {assigned.length > 0 ? (
        <BudgetLines rows={assigned.slice(0, 3)} money={money} />
      ) : (
        <p className="pb-3 text-sm text-muted-foreground">
          Puedes poner un tope para cada gasto variable.
        </p>
      )}
    </section>
  );
}
