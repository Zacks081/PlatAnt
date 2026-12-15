"use client";

import { useActionState, useState } from "react";

import {
  DateRow,
  FieldCard,
  HeroMoney,
  SelectRow,
  StepperRow,
  type Option,
} from "@/components/forms/fields";
import { Button } from "@/components/ui/button";
import { installment } from "@/lib/credit-card/schedule";
import type { CalendarDate } from "@/lib/dates";
import { emptyFormState, type FormState } from "@/lib/forms";
import { formatMoney } from "@/lib/money";

type AdvanceFormProps = {
  action: (previous: FormState, formData: FormData) => Promise<FormState>;
  /** Cuenta o efectivo. Al editar, el avance ya entró a uno y no se cambia. */
  pockets: Option[];
  editing: boolean;
  rate: { monthly: number; estimated: boolean };
  currency: string;
  today: CalendarDate;
  minDate: CalendarDate;
  initial: { amount?: number; pocket: string; installments: number; date: string };
  autoFocus: boolean;
};

/** Avance de la tarjeta: plata prestada que entra a la cuenta o al efectivo y se paga a cuotas. */
export function AdvanceForm({
  action,
  pockets,
  editing,
  rate,
  currency,
  today,
  minDate,
  initial,
  autoFocus,
}: AdvanceFormProps) {
  const [state, formAction, isPending] = useActionState(action, emptyFormState);
  const value = (name: string, saved: string | number | undefined = "") =>
    state.values?.[name] ?? String(saved);
  const errors = state.errors ?? {};
  const [amount, setAmount] = useState<number | null>(initial.amount ?? null);
  const [installments, setInstallments] = useState(value("installments", initial.installments));
  const count = Number(installments) || 1;
  const first = amount
    ? installment({ kind: "advance", principal: amount, installmentsCount: count }, 1, rate.monthly)
    : null;
  const money = (figure: number) => formatMoney(figure, { currency });
  const [pocket, setPocket] = useState(value("pocket", initial.pocket));
  const pocketLabel = pockets.find((option) => option.value === pocket)?.label;

  return (
    <form action={formAction} noValidate className="flex flex-1 flex-col gap-5">
      <HeroMoney
        name="amount"
        label="Valor del avance"
        tone="apartado"
        defaultValue={value("amount", initial.amount)}
        error={errors.amount}
        onValueChange={setAmount}
        autoFocus={autoFocus}
      />
      <FieldCard>
        {editing ? (
          <div className="flex min-h-14 items-center justify-between gap-3">
            <span className="text-muted-foreground">Entró a</span>
            <span className="font-semibold">{pocketLabel}</span>
            <input type="hidden" name="pocket" value={initial.pocket} />
          </div>
        ) : (
          <SelectRow
            name="pocket"
            label="Entra a"
            options={pockets}
            defaultValue={pocket}
            onValueChange={setPocket}
            error={errors.pocket}
          />
        )}
        <StepperRow
          name="installments"
          label="Cuotas"
          value={installments}
          onChange={setInstallments}
          min={1}
          max={120}
          error={errors.installments}
        />
        <div className="flex min-h-14 items-center justify-between gap-3">
          <span className="text-muted-foreground">Interés mensual</span>
          <span className="font-semibold tabular-nums">
            {rate.monthly} %{rate.estimated && " estimado"}
          </span>
        </div>
        <DateRow
          name="date"
          label="Fecha"
          min={minDate}
          max={today}
          defaultValue={value("date", initial.date)}
          error={errors.date}
        />
      </FieldCard>

      <section className="flex flex-col gap-1.5 rounded-[24px] bg-card px-5 py-[18px]">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-muted-foreground">Primera cuota</span>
          <span className="font-display text-lg font-semibold text-apartado tabular-nums">
            {first ? `unos ${money(first)}` : "—"}
          </span>
        </div>
        <p className="text-[13px] text-muted-foreground">
          No es un ingreso: la plata entra a tu {pocketLabel?.toLowerCase() ?? "cuenta"} y la deuda
          de la tarjeta sube {amount ? money(amount) : "lo mismo"}. Las cuotas van bajando y se
          apartan solas de tus quincenas.
        </p>
      </section>

      <div className="mt-auto flex flex-col gap-3 pt-4">
        <p role="alert" className="px-1 text-sm text-gasto empty:hidden">
          {state.message}
        </p>
        <Button type="submit" size="lg" disabled={isPending} className="w-full">
          {isPending ? "Guardando…" : "Guardar avance"}
        </Button>
      </div>
    </form>
  );
}
