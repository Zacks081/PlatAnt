import { CategoryIcon } from "@/components/movements/category-icon";
import type { PeriodSpending } from "@/lib/pay-periods/spending";
import { cn } from "@/lib/utils";

type MoneyFormat = (value: number) => string;

/** El estado de la quincena: pinta la tarjeta del balance y le pone palabras. */
export const SPENDING_STATE = {
  good: {
    title: "Vas a buen ritmo",
    card: "border-estado-bueno-borde bg-estado-bueno-fondo",
    text: "text-estado-bueno-texto",
    strong: "text-estado-bueno",
  },
  regular: {
    title: "Vas justo",
    card: "border-estado-regular-borde bg-estado-regular-fondo",
    text: "text-estado-regular-texto",
    strong: "text-estado-regular",
  },
  bad: {
    title: "Te pasaste",
    card: "border-estado-malo-borde bg-estado-malo-fondo",
    text: "text-estado-malo-texto",
    strong: "text-estado-malo",
  },
} as const;

/** Cuánto puede gastar hoy, cuándo llega el próximo pago y en qué está la plata. */
export function AvailableToday({
  spending,
  nextPay,
  money,
}: {
  spending: PeriodSpending;
  /** Cada texto va en su línea: «Te pagan el vie 13 nov,» y «en 8 días». */
  nextPay: string[];
  money: MoneyFormat;
}) {
  const segments = [
    { label: "Libre", amount: Math.max(0, spending.available), color: "bg-libre" },
    { label: "Separado", amount: spending.committed, color: "bg-apartado" },
    { label: "Gastado", amount: spending.spent, color: "bg-gasto" },
  ];

  return (
    <section className="flex flex-col gap-4 rounded-[28px] bg-card p-5">
      <div className="flex flex-wrap items-end justify-between gap-x-2 gap-y-1">
        <div className="flex flex-col gap-1">
          <h2 className="text-muted-foreground">
            {spending.overdue ? "Te queda para gastar" : "Hoy puedes gastar"}
          </h2>
          <p
            className={cn(
              "font-display text-[40px] leading-none font-bold tracking-[-0.03em] tabular-nums",
              spending.available > 0 ? "text-libre" : "text-gasto",
            )}
          >
            {money(spending.daily ?? Math.max(0, spending.available))}
          </p>
        </div>
        <p className="min-w-24 flex-1 pb-[3px] text-right text-[13px] text-muted-foreground">
          {nextPay.map((line) => (
            <span key={line} className="block">
              {line}
            </span>
          ))}
        </p>
      </div>
      <div aria-hidden="true" className="flex h-2.5 gap-[3px]">
        {segments
          .filter(({ amount }) => amount > 0)
          .map(({ label, amount, color }) => (
            <span
              key={label}
              className={cn("min-w-1 rounded-full", color)}
              style={{ flex: `${amount} 1 0` }}
            />
          ))}
      </div>
      <dl className="grid grid-cols-3 gap-2">
        {segments.map(({ label, amount, color }) => (
          <div key={label} className="flex min-w-0 flex-col gap-0.5">
            <dt className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
              <span aria-hidden="true" className={cn("size-2 rounded-full", color)} />
              {label}
            </dt>
            <dd className="font-semibold tabular-nums">{money(amount)}</dd>
          </div>
        ))}
      </dl>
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
