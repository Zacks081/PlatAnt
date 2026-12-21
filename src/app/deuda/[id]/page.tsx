import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { ItemHeader, Screen, ScreenFallback } from "@/components/onboarding/screen";
import { buttonVariants } from "@/components/ui/button";
import { DEBTS_PATH } from "@/lib/credit-card/paths";
import { formatIsoDate, todayInTimeZone } from "@/lib/dates";
import { debtEditPath, debtPayPath, debtReconcilePath } from "@/lib/debts/paths";
import { openDebt } from "@/lib/debts/page-data";
import { debtStatus } from "@/lib/debts/schedule";
import { formatMoney } from "@/lib/money";
import { onDayLabel } from "@/lib/movements/format";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Deuda" };

/** Una deuda: cuánto se debe, cómo van las cuotas y desde aquí se paga, se cuadra o se edita. */
export default function DebtPage({ params }: PageProps<"/deuda/[id]">) {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <Debt params={params} />
    </Suspense>
  );
}

async function Debt({ params }: Pick<PageProps<"/deuda/[id]">, "params">) {
  const { user, debt } = await openDebt(params);
  const today = todayInTimeZone(user.timeZone);
  const status = debtStatus(debt, today);
  const money = (amount: number) => formatMoney(amount, { currency: user.currency });
  const next = status.next;
  const paid = Math.max(0, debt.principal - debt.balance);

  return (
    <Screen>
      <ItemHeader
        backHref={DEBTS_PATH}
        title={debt.name}
        action={
          <Link
            href={debtEditPath(debt.id)}
            className="flex h-11 items-center rounded-full px-2 font-semibold text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            Editar
          </Link>
        }
      />

      <section className="flex flex-col gap-1 rounded-[28px] bg-card p-5">
        <p className="text-muted-foreground">{status.done ? "Ya no debes nada" : "Debes"}</p>
        <p className="font-display text-[clamp(36px,11vw,44px)] leading-[1.05] font-bold tracking-[-0.03em] tabular-nums">
          {money(Math.max(0, debt.balance))}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          {status.done ? (
            <span className="font-semibold text-libre">La terminaste de pagar</span>
          ) : status.late > 0 ? (
            <span className="font-semibold text-gasto">Tienes {money(status.late)} atrasado</span>
          ) : (
            next && (
              <>
                {debt.dueDate ? "Pago único" : `Cuota ${next.number} de ${status.count}`} ·{" "}
                {money(next.amount)} {onDayLabel(formatIsoDate(next.dueOn), today)}
              </>
            )
          )}
        </p>
        {paid > 0 && (
          <p className="text-sm text-muted-foreground">
            Ya pagaste {money(paid)} de {money(debt.principal)}
          </p>
        )}
      </section>

      <p className="px-1 text-[13px] text-muted-foreground">
        {debt.monthlyRate
          ? `Interés de ${debt.monthlyRate.toLocaleString("es-CO")} % mensual: de cada pago la app separa los intereses, y la deuda baja solo por el capital.`
          : "Sin intereses: todo lo que pagas baja la deuda. Si quien te prestó cobra algo más, cuadra la deuda."}
        {status.bill?.paid && " Ya pagaste la cuota de este mes."}
      </p>

      <div className="mt-auto flex flex-col gap-3 pt-4">
        {!status.done && (
          <Link
            href={debtPayPath(debt.id)}
            className={buttonVariants({ size: "lg", className: "w-full" })}
          >
            Pagar
          </Link>
        )}
        <Link
          href={debtReconcilePath(debt.id)}
          className={cn(buttonVariants({ variant: "outline", size: "lg" }), "w-full")}
        >
          Cuadrar con quien te prestó
        </Link>
      </div>
    </Screen>
  );
}
