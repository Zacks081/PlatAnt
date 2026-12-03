import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";

import { ItemHeader, Screen, ScreenFallback } from "@/components/onboarding/screen";
import { BudgetLines } from "@/components/pay-periods/spending-cards";
import { buttonVariants } from "@/components/ui/button";
import { formatIsoDate, todayInTimeZone } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import { openApp } from "@/lib/movements/data";
import { dayLabel } from "@/lib/movements/format";
import { getPreviousPeriod } from "@/lib/pay-periods/data";
import { periodClosingPath } from "@/lib/pay-periods/spending";
import { getPeriodSpending } from "@/lib/pay-periods/spending-data";
import { QUINCENA_PATH } from "@/lib/pay-periods/summary";

export const metadata: Metadata = { title: "Cierre de quincena" };
type Props = Pick<PageProps<"/quincena/cierre/[id]">, "params">;

export default function ClosingPage({ params }: Props) {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <Closing params={params} />
    </Suspense>
  );
}

async function Closing({ params }: Props) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const { db, user } = await openApp();
  const today = todayInTimeZone(user.timeZone);
  const spending = await getPeriodSpending(db, id, formatIsoDate(today));
  if (spending === null || (spending && !spending.nextStart)) notFound();
  const older = spending ? await getPreviousPeriod(db, id) : null;
  const money = (value: number) => formatMoney(value, { currency: user.currency });
  return (
    <Screen>
      <ItemHeader backHref={QUINCENA_PATH} title="Cierre de quincena" />
      {spending ? (
        <>
          <section className="rounded-[28px] bg-card p-5">
            <p className="text-sm text-muted-foreground">
              Del {dayLabel(spending.startsOn, today)} al {dayLabel(spending.asOf, today)}
            </p>
            <p className="mt-2 text-sm text-muted-foreground">
              {spending.available < 0 ? "Te faltó" : "Te quedó libre"}
            </p>
            <p className="font-display text-[36px] font-bold tabular-nums">
              {money(Math.abs(spending.available))}
            </p>
            <dl className="mt-3 grid gap-2 border-t border-border pt-3 text-sm tabular-nums">
              {[
                ["Recibiste", spending.received],
                ["Tope de gastos variables", spending.planned],
                ["Gastaste en variables", spending.spent],
                ["Pagaste en gastos fijos", spending.fixedPaid],
                ["Saldo protegido", spending.protected],
                ["Compromisos por cubrir", spending.missing],
                ["Sin registrar", spending.reconciled],
              ].map(([label, value]) => (
                <div key={label} className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="font-semibold">{money(Number(value))}</dd>
                </div>
              ))}
            </dl>
          </section>
          <section className="rounded-[28px] bg-card p-5">
            <h2 className="font-display text-lg font-semibold">Gastos por categoría</h2>
            {spending.categories.length ? (
              <BudgetLines rows={spending.categories} money={money} />
            ) : (
              <p className="mt-2 text-sm text-muted-foreground">
                Esta quincena no tuvo gastos variables ni topes.
              </p>
            )}
          </section>
        </>
      ) : (
        <p className="rounded-[28px] bg-card p-5">
          Tu pago está guardado. El cierre estará disponible al actualizar la base.
        </p>
      )}
      <div className="flex flex-col gap-2">
        <Link href={QUINCENA_PATH} className={buttonVariants({ size: "lg" })}>
          Ir a tu quincena
        </Link>
        {older && (
          <Link
            href={periodClosingPath(older.id)}
            className={buttonVariants({ variant: "outline", size: "lg" })}
          >
            Cierre anterior
          </Link>
        )}
      </div>
    </Screen>
  );
}
