"use client";

import { useActionState, useState } from "react";

import { HeroMoney } from "@/components/forms/fields";
import { Button } from "@/components/ui/button";
import { emptyFormState, type FormState } from "@/lib/forms";
import { formatMoney } from "@/lib/money";
import { parseMoneyInput } from "@/lib/money-input";
import { reconciliation, reconciliationLabel } from "@/lib/pockets/pockets";
import { cn } from "@/lib/utils";

type ReconcileFormProps = {
  action: (previous: FormState, formData: FormData) => Promise<FormState>;
  /** Lo que calcula la app para el bolsillo. En la tarjeta es la deuda en negativo. */
  expected: number;
  currency: string;
  /** Cuadre de la tarjeta: se escribe cuánto dice el banco que se debe. */
  card?: boolean;
};

/**
 * Cuadre de saldo: se escribe cuánto hay de verdad (o, en la tarjeta, cuánto se debe) y, antes
 * de confirmar, se ve la diferencia y cómo se va a registrar.
 */
export function ReconcileForm({ action, expected, currency, card = false }: ReconcileFormProps) {
  const [state, formAction, isPending] = useActionState(action, emptyFormState);
  const [actual, setActual] = useState<number | null>(() =>
    parseMoneyInput(state.values?.actual ?? ""),
  );
  const money = (amount: number) => formatMoney(amount, { currency });
  // En la tarjeta el saldo es la deuda en negativo: más deuda es un gasto en la tarjeta.
  const shown = card ? -expected : expected;
  const result = actual === null ? null : reconciliation(expected, card ? -actual : actual);
  const worse = result?.kind === "expense";
  const better = result?.kind === "income";
  const question = card ? "¿Cuánto dice el banco que debes?" : "¿Cuánto tienes de verdad?";

  return (
    <form action={formAction} noValidate className="flex flex-1 flex-col gap-5">
      <div className="flex flex-col gap-1">
        <p className="text-center text-muted-foreground">{question}</p>
        <HeroMoney
          name="actual"
          label={question.slice(1, -1)}
          tone={card ? "gasto" : "neutral"}
          defaultValue={state.values?.actual}
          error={state.errors?.actual}
          onValueChange={setActual}
          autoFocus
        />
      </div>
      {/* El saldo que se ve aquí es contra el que se cuadra: si cambia, la base de datos avisa. */}
      <input type="hidden" name="expected" value={expected} />

      <dl className="flex flex-col divide-y divide-border rounded-[24px] bg-card px-5">
        <div className="flex min-h-14 items-center justify-between gap-3">
          <dt className="text-muted-foreground">{card ? "PlatAnt calcula" : "Según la app"}</dt>
          <dd className={cn("font-semibold tabular-nums", !card && shown < 0 && "text-gasto")}>
            {money(shown)}
          </dd>
        </div>
        <div className="flex min-h-14 items-center justify-between gap-3">
          <dt className="text-muted-foreground">Diferencia</dt>
          <dd
            className={cn(
              "font-display text-lg font-bold tabular-nums",
              worse && "text-gasto",
              better && "text-libre",
              (!result || result.kind === "none") && "text-muted-foreground",
            )}
          >
            {!result
              ? "—"
              : result.kind === "none"
                ? money(0)
                : `${worse === card ? "+" : "−"}${money(result.amount)}`}
          </dd>
        </div>
      </dl>

      <p aria-live="polite" className="px-1 text-[13px] text-muted-foreground">
        {card ? cardNote() : cashNote()}
      </p>

      <div className="mt-auto flex flex-col gap-3 pt-4">
        <p role="alert" className="px-1 text-sm text-gasto empty:hidden">
          {state.message}
        </p>
        <Button type="submit" size="lg" disabled={isPending} className="w-full">
          {isPending ? "Cuadrando…" : "Cuadrar"}
        </Button>
      </div>
    </form>
  );

  function cashNote() {
    if (!result) return "Mira tu app del banco o cuenta tu billetera y escribe cuánto hay.";
    if (result.kind === "none") return "Tu saldo ya cuadra: no se registra nada.";
    const gap = worse
      ? `Te faltan ${money(result.amount)} frente a lo que dice la app`
      : `Tienes ${money(result.amount)} más de lo que dice la app`;
    return `${gap}. Quedan anotados como «${reconciliationLabel(result.kind)}» y tu saldo pasa a ${money(actual ?? 0)}.`;
  }

  function cardNote() {
    if (!result) return "Mira la app del banco y escribe la deuda total.";
    if (result.kind === "none") return "Tu deuda ya cuadra con el banco: no se registra nada.";
    const after = `la deuda queda en ${money(actual ?? 0)}, igual que en el banco`;
    return worse
      ? `Los ${money(result.amount)} se registran como «Intereses y cargos» y ${after}.`
      : `Debes ${money(result.amount)} menos de lo que decía la app. Se corrige tu deuda y queda en ${money(actual ?? 0)}, igual que en el banco.`;
  }
}
