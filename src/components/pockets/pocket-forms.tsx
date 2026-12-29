"use client";

import { useActionState, useState } from "react";

import { DateRow, FieldCard, HeroMoney, SelectRow } from "@/components/forms/fields";
import { Button } from "@/components/ui/button";
import type { PocketFormState } from "@/app/bolsillos/actions";
import type { CalendarDate } from "@/lib/dates";
import type { CashPocket } from "@/lib/pockets/pockets";

const SOURCES = [
  { value: "account", label: "Cuenta" },
  { value: "cash", label: "Efectivo" },
];

type Action = (previous: PocketFormState, formData: FormData) => Promise<PocketFormState>;

type CommonProps = {
  action: Action;
  today: CalendarDate;
  minDate: CalendarDate;
  initial: { amount?: number; date: string };
  /** El nombre del bolsillo (el del gasto fijo). */
  pocketName: string;
  source: CashPocket;
};

function StaticRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-h-14 items-center justify-between gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="min-w-0 truncate font-semibold">{value}</span>
    </div>
  );
}

/** Reservar o liberar plata en su medio físico. Con `goal`, es aportar a una meta o sacar de ella. */
export function PocketMoveForm({
  action,
  today,
  minDate,
  initial,
  pocketName,
  source,
  into,
  goal = false,
}: CommonProps & { into: boolean; goal?: boolean }) {
  const [state, formAction, isPending] = useActionState(action, {});
  const value = (name: string, saved: string | number | undefined = "") =>
    state.values?.[name] ?? String(saved);
  const errors = state.errors ?? {};
  const pocket = goal ? pocketName : `Bolsillo ${pocketName}`;
  const put = goal ? "aportas" : "separas";

  return (
    <form action={formAction} noValidate className="flex flex-1 flex-col gap-5">
      <div className="flex flex-col gap-1">
        <p className="text-center text-muted-foreground">
          {into ? `¿Cuánto ${put}?` : "¿Cuánto sacas?"}
        </p>
        <HeroMoney
          name="amount"
          label={into ? `Cuánto ${put}` : "Cuánto sacas"}
          tone="neutral"
          defaultValue={value("amount", initial.amount)}
          error={errors.amount}
          autoFocus
        />
      </div>
      <FieldCard>
        <StaticRow label={goal ? "Meta" : "Bolsillo"} value={pocket} />
        <SelectRow
          name="source"
          label={into ? (goal ? "Sale de" : "Separar de") : "Vuelve a"}
          options={SOURCES}
          defaultValue={value("source", source)}
          error={errors.source}
        />
        <DateRow
          name="date"
          label="Fecha"
          min={minDate}
          max={today}
          defaultValue={value("date", initial.date)}
          error={errors.date}
        />
      </FieldCard>
      <p className="px-1 text-[13px] text-muted-foreground">
        {goal
          ? into
            ? "La plata sigue en tu cuenta o en efectivo, pero queda guardada para la meta: ya no está libre para gastar."
            : "La plata vuelve a estar libre para gastar."
          : "La plata sigue en tu cuenta o en efectivo. Aquí solo cambia cuánto tienes separado."}
      </p>

      <div className="mt-auto flex flex-col gap-3 pt-4">
        <p role="alert" className="px-1 text-sm text-gasto empty:hidden">
          {state.message}
        </p>
        <Button type="submit" size="lg" disabled={isPending} className="w-full">
          {isPending ? "Guardando…" : into ? (goal ? "Aportar" : "Separar") : "Sacar"}
        </Button>
      </div>
    </form>
  );
}

/**
 * Pagar el gasto desde su bolsillo. El valor viene lleno con el del gasto fijo y se puede
 * cambiar. Si la reserva en el medio elegido no alcanza, pregunta si quieres completarla.
 */
export function PocketPayForm({
  action,
  today,
  minDate,
  initial,
  pocketName,
  source,
  dueLabel,
  recordedAs,
  note,
}: CommonProps & { dueLabel: string; recordedAs: string; note?: string }) {
  const [state, formAction, isPending] = useActionState(action, {});
  const value = (name: string, saved: string | number | undefined = "") =>
    state.values?.[name] ?? String(saved);
  const errors = state.errors ?? {};
  // «Cancelar» esconde el aviso hasta el siguiente intento, para cambiar el valor si hace falta.
  const [dismissed, setDismissed] = useState<PocketFormState | null>(null);
  const shortfall = dismissed === state ? undefined : state.shortfall;

  return (
    <form action={formAction} noValidate className="flex flex-1 flex-col gap-5">
      <div className="flex flex-col gap-1">
        <p className="text-center text-muted-foreground">¿Cuánto pagaste?</p>
        <HeroMoney
          name="amount"
          label="Cuánto pagaste"
          tone="gasto"
          defaultValue={value("amount", initial.amount)}
          error={errors.amount}
          autoFocus={false}
        />
      </div>
      <FieldCard>
        <StaticRow label="Bolsillo" value={pocketName} />
        <StaticRow label="Vencimiento" value={dueLabel} />
        <SelectRow
          name="source"
          label="Pagaste con"
          options={SOURCES}
          defaultValue={value("source", source)}
          error={errors.source}
        />
        <DateRow
          name="date"
          label="Fecha"
          min={minDate}
          max={today}
          defaultValue={value("date", initial.date)}
          error={errors.date}
        />
        <StaticRow label="Se registra como" value={recordedAs} />
      </FieldCard>
      {note && <p className="px-1 text-[13px] text-muted-foreground">{note}</p>}

      <div className="mt-auto flex flex-col gap-3 pt-4">
        <p role="alert" className="px-1 text-sm text-gasto empty:hidden">
          {state.message}
        </p>
        {shortfall ? (
          <div
            role="alert"
            className="flex flex-col gap-3 rounded-[24px] border border-estado-regular-borde bg-estado-regular-fondo p-5"
          >
            <p className="text-sm text-estado-regular-texto">
              <span className="font-semibold text-estado-regular">No alcanza.</span>{" "}
              {shortfall.message}
            </p>
            <Button
              type="submit"
              name="cover"
              value={value("source", source)}
              size="lg"
              disabled={isPending}
              className="w-full"
            >
              {isPending ? "Pagando…" : shortfall.label}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="lg"
              className="w-full"
              onClick={() => {
                setDismissed(state);
                document.querySelector<HTMLInputElement>('input[name="amount"]')?.focus();
              }}
            >
              Cancelar
            </Button>
          </div>
        ) : (
          <Button type="submit" size="lg" disabled={isPending} className="w-full">
            {isPending ? "Pagando…" : "Pagar"}
          </Button>
        )}
      </div>
    </form>
  );
}
