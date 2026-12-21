import { Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { AppHeader } from "@/components/app/app-header";
import { Screen, ScreenFallback } from "@/components/onboarding/screen";
import { SPENDING_STATE } from "@/components/pay-periods/spending-cards";
import { buttonVariants } from "@/components/ui/button";
import { formatIsoDate, todayInTimeZone } from "@/lib/dates";
import { getGoalsData, type GoalData } from "@/lib/goals/data";
import {
  goalContributePath,
  goalEditPath,
  goalWithdrawPath,
  NEW_GOAL_PATH,
} from "@/lib/goals/paths";
import { goalStatus, type GoalStatus } from "@/lib/goals/schedule";
import { formatMoney } from "@/lib/money";
import { openApp } from "@/lib/movements/data";
import { formatLongDate } from "@/lib/onboarding/labels";
import { getCurrentPeriod } from "@/lib/pay-periods/data";
import { getPeriodSpending } from "@/lib/pay-periods/spending-data";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Metas" };

/** Metas: una tarjeta por meta con lo ahorrado, cómo va y cuánto aportar. */
export default function GoalsPage() {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <Goals />
    </Suspense>
  );
}

async function Goals() {
  const { user, db } = await openApp();
  const today = todayInTimeZone(user.timeZone);
  const [goals, period] = await Promise.all([
    getGoalsData(db, user.timeZone),
    getCurrentPeriod(db),
  ]);
  const spending = period
    ? await getPeriodSpending(
        db,
        user,
        period.id,
        formatIsoDate(today),
        undefined,
        undefined,
        goals,
      )
    : null;
  const money = (amount: number) => formatMoney(amount, { currency: user.currency });
  const thisPeriod = user.payDays.length > 1 ? "esta quincena" : "este mes";

  return (
    <Screen>
      <div className="flex flex-col gap-3 text-[15px] leading-[1.35]">
        <AppHeader
          name={user.name}
          title="Metas"
          action={
            <Link
              href={NEW_GOAL_PATH}
              className="flex h-11 items-center gap-1 rounded-full bg-primary pr-3.5 pl-2.5 text-sm font-semibold text-primary-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <Plus aria-hidden="true" className="size-4" />
              Nueva meta
            </Link>
          }
        />

        {goals.length === 0 && (
          <section className="flex flex-col gap-2 rounded-[28px] bg-card p-5">
            <p className="font-display text-lg font-semibold">Todavía no tienes metas</p>
            <p className="text-muted-foreground">
              Un viaje, una moto o un colchón para emergencias: ponle un valor y la app te dice
              cuánto guardar de cada pago.
            </p>
          </section>
        )}

        {goals.map((goal) => (
          <GoalCard
            key={goal.id}
            goal={goal}
            status={goalStatus(goal, today, user.payDays, spending?.range ?? null)}
            money={money}
            thisPeriod={thisPeriod}
          />
        ))}
      </div>
    </Screen>
  );
}

/** El resumen de una meta, como en el mockup: la cifra, cómo va y un punto por aporte. */
function GoalCard({
  goal,
  status,
  money,
  thisPeriod,
}: {
  goal: GoalData;
  status: GoalStatus;
  money: (amount: number) => string;
  thisPeriod: string;
}) {
  const state = SPENDING_STATE[status.state];
  const unit = status.everyPay ? "por quincena" : "al mes";
  const units = status.everyPay ? "quincenas" : "meses";
  const { total, contributed, setAside } = status.dots;
  const pending = total - contributed;

  const [title, detail] = status.done
    ? ["¡Lo lograste!", "ya tienes todo"]
    : status.passed
      ? ["No llegaste a la fecha", `te faltan ${money(status.left)}`]
      : !goal.targetDate
        ? ["Vas bien", `te faltan ${money(status.left)}`]
        : status.state === "bad"
          ? ["No alcanzas a la fecha", `quedan ${status.slotsLeft} ${units}`]
          : status.state === "regular"
            ? ["Vas atrasado", `ahora son ${money(status.needed)} ${unit}`]
            : ["Vas a tiempo", `te faltan ${pending} ${pending === 1 ? "aporte" : "aportes"}`];

  const advice = status.done
    ? "Ya juntaste lo de esta meta. Saca la plata cuando la vayas a usar."
    : status.passed
      ? `La fecha ya pasó. Cámbiala o sigue aportando ${money(status.perSlot)} ${unit}.`
      : !goal.targetDate
        ? `Aportas ${money(status.perSlot)} ${unit}.`
        : status.state === "good"
          ? `Con ${money(status.perSlot)} ${unit} llegas a tiempo.`
          : `Para llegar a tiempo necesitas ${money(status.needed)} ${unit}.`;
  const now = status.done
    ? ""
    : status.reserve > 0
      ? ` De ${thisPeriod} se apartan ${money(status.reserve)}.`
      : status.now > 0
        ? ` Ya aportaste ${money(status.now)} ${thisPeriod}.`
        : "";

  const dotLabel = `${total} aportes en total: ${contributed} hechos${setAside ? `, 1 apartado ${thisPeriod}` : ""} y ${total - contributed - setAside} por hacer`;

  return (
    <div className="flex flex-col gap-3">
      <section
        className={cn("flex flex-col gap-[22px] rounded-[28px] border px-5 py-[22px]", state.card)}
      >
        <div className="flex flex-col gap-1">
          <h2 className="font-display text-[22px] font-semibold break-words">{goal.name}</h2>
          <p className={state.text}>
            {goal.targetDate
              ? `Para el ${formatLongDate(goal.targetDate)}`
              : `Sin fecha · ${money(status.perSlot)} ${unit}`}
          </p>
          <p className="mt-4 font-display text-[clamp(40px,13.3vw,52px)] leading-none font-bold tracking-[-0.03em] tabular-nums">
            {money(goal.saved)}
          </p>
          <p className={cn("mt-1.5", state.text)}>
            ahorrados de <span className="font-semibold text-foreground">{money(goal.target)}</span>
          </p>
          <p className={cn("mt-2 text-sm", state.text)}>
            <span className={cn("font-semibold", state.strong)}>{title}</span> · {detail}
          </p>
        </div>

        {total <= 36 ? (
          <div
            role="img"
            aria-label={dotLabel}
            className="grid grid-cols-[repeat(9,22px)] justify-between gap-y-3.5"
          >
            {Array.from({ length: total }, (_, index) => (
              <span
                key={index}
                className={cn(
                  "size-[22px] rounded-full",
                  index < contributed
                    ? "bg-libre"
                    : index < contributed + setAside
                      ? "bg-apartado"
                      : "border-[1.5px] border-white/25",
                )}
              />
            ))}
          </div>
        ) : (
          <div
            role="img"
            aria-label={dotLabel}
            className="flex h-2.5 overflow-hidden rounded-full bg-white/10"
          >
            <span className="bg-libre" style={{ width: `${(contributed / total) * 100}%` }} />
            <span className="bg-apartado" style={{ width: `${(setAside / total) * 100}%` }} />
          </div>
        )}

        <div className={cn("flex flex-col gap-2 text-[13px]", state.text)}>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="flex items-center gap-1.5">
              <span aria-hidden="true" className="size-2 rounded-full bg-libre" />
              Aportado
            </span>
            <span className="flex items-center gap-1.5">
              <span aria-hidden="true" className="size-2 rounded-full bg-apartado" />
              Apartado
            </span>
            <span className="flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="size-2 rounded-full border-[1.5px] border-white/25"
              />
              Por aportar
            </span>
          </div>
          <p>
            Cada {total <= 36 ? "punto" : "parte"} es un aporte de {money(status.plan)}.
          </p>
        </div>
      </section>

      <section className="flex flex-col gap-4 rounded-[28px] bg-card p-5">
        <p className="text-base leading-[1.45]">
          {advice}
          {now}
        </p>
        {!status.done && (
          <Link
            href={goalContributePath(goal.id)}
            className={cn(buttonVariants({ variant: "outline", size: "lg" }), "w-full")}
          >
            Aportar ahora
          </Link>
        )}
        <div className="-mt-1.5 flex justify-center gap-1">
          {[
            ...(goal.saved > 0 ? [{ href: goalWithdrawPath(goal.id), label: "Sacar plata" }] : []),
            { href: goalEditPath(goal.id), label: "Editar" },
          ].map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="flex h-11 items-center rounded-full px-2.5 text-sm font-semibold whitespace-nowrap text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {link.label}
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
