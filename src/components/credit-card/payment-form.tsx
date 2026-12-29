"use client";

import { useActionState, useState } from "react";

import { DateRow, FieldCard, HeroMoney, SelectRow, type Option } from "@/components/forms/fields";
import { Button } from "@/components/ui/button";
import type { CalendarDate } from "@/lib/dates";
import { emptyFormState, type FormState } from "@/lib/forms";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

type PaymentFormProps = {
  action: (previous: FormState, formData: FormData) => Promise<FormState>;
  pockets: Option[];
  /**
   * Atajos del valor: la cuota del mes (0 si ya se pagó o no hay) y toda la deuda con los
   * intereses del mes. Al editar no hay.
   */
  shortcuts: { month: number; all: number; billPaid: boolean } | null;
  /** Si la cuota del mes ya está apartada: pagarla no cambia el libre para gastar. */
  setAside: boolean;
  currency: string;
  today: CalendarDate;
  minDate: CalendarDate;
  initial: { amount?: number; pocket: string; date: string };
  autoFocus: boolean;
  /** Cómo queda en el historial: «Pago de tarjeta» o «Pago de deuda». */
  label?: string;
};

/** Pagar la tarjeta o una deuda: un traslado de la cuenta o el efectivo a la deuda, no un gasto. */
export function CardPaymentForm({
  action,
  pockets,
  shortcuts,
  setAside,
  currency,
  today,
  minDate,
  initial,
  autoFocus,
  label = "Pago de tarjeta",
}: PaymentFormProps) {
  const [state, formAction, isPending] = useActionState(action, emptyFormState);
  const value = (name: string, saved: string | number | undefined = "") =>
    state.values?.[name] ?? String(saved);
  const errors = state.errors ?? {};
  const [amount, setAmount] = useState<number | null>(initial.amount ?? null);
  // Un atajo vuelve a montar el campo con su valor: el campo del valor no es controlado.
  const [preset, setPreset] = useState<{ amount: number; key: number } | null>(null);
  const money = (figure: number) => formatMoney(figure, { currency });
  const chips = shortcuts
    ? [
        { label: "Cuota del mes", amount: shortcuts.month },
        { label: "Toda la deuda", amount: shortcuts.all },
      ].filter((chip) => chip.amount > 0)
    : [];

  const month = shortcuts?.month ?? 0;
  const note = !shortcuts
    ? "Este pago no cuenta como gasto. Una parte baja tu deuda y otra paga los intereses, si los hay; la app hace esa cuenta."
    : month === 0
      ? `${shortcuts.billPaid ? "Ya pagaste la cuota de este mes." : "Este mes no tienes cuota por pagar."} Todo lo que pagues ahora baja tu deuda, y terminas de pagar antes.`
      : amount !== null && amount > month
        ? `Pagas ${money(amount - month)} más que la cuota. Eso baja tu deuda, y terminas de pagar antes.`
        : amount !== null && amount < month
          ? `Pagas menos de la cuota del mes: los ${money(month - amount)} que faltan siguen pendientes.`
          : setAside
            ? "La cuota de este mes ya estaba separada, así que tu libre para gastar no cambia. Si pagas más, lo que sobra baja tu deuda."
            : "Este pago no cuenta como gasto. Una parte baja tu deuda y otra paga los intereses, si los hay; la app hace esa cuenta. Si pagas más, lo que sobra baja tu deuda.";

  return (
    <form action={formAction} noValidate className="flex flex-1 flex-col gap-5">
      <div className="flex flex-col gap-1">
        <p className="text-center text-muted-foreground">¿Cuánto pagaste?</p>
        <HeroMoney
          key={preset?.key ?? 0}
          name="amount"
          label="Cuánto pagaste"
          tone="gasto"
          defaultValue={preset ? preset.amount : value("amount", initial.amount)}
          error={errors.amount}
          onValueChange={setAmount}
          autoFocus={autoFocus && !preset}
        />
      </div>
      {chips.length > 0 && (
        <div className="-mt-2 flex justify-center gap-2">
          {chips.map((chip) => (
            <button
              key={chip.label}
              type="button"
              aria-pressed={amount === chip.amount}
              onClick={() => {
                setPreset((current) => ({ amount: chip.amount, key: (current?.key ?? 0) + 1 }));
                setAmount(chip.amount);
              }}
              className={cn(
                "flex h-11 items-center rounded-full px-4 text-sm font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                amount === chip.amount
                  ? "bg-foreground text-background"
                  : "border border-border text-muted-foreground",
              )}
            >
              {chip.label}
            </button>
          ))}
        </div>
      )}
      <FieldCard>
        <SelectRow
          name="pocket"
          label="Sale de"
          options={pockets}
          defaultValue={value("pocket", initial.pocket)}
          error={errors.pocket}
        />
        <DateRow
          name="date"
          label="Fecha"
          min={minDate}
          max={today}
          defaultValue={value("date", initial.date)}
          error={errors.date}
        />
        <div className="flex min-h-14 items-center justify-between gap-3">
          <span className="text-muted-foreground">Se registra como</span>
          <span className="font-semibold">{label}</span>
        </div>
      </FieldCard>
      <p aria-live="polite" className="px-1 text-[13px] text-muted-foreground">
        {note}
      </p>

      <div className="mt-auto flex flex-col gap-3 pt-4">
        <p role="alert" className="px-1 text-sm text-gasto empty:hidden">
          {state.message}
        </p>
        <Button type="submit" size="lg" disabled={isPending} className="w-full">
          {isPending ? "Guardando…" : amount ? `Pagar ${money(amount)}` : "Pagar"}
        </Button>
      </div>
    </form>
  );
}
