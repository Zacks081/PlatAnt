"use client";

import { useActionState, useState } from "react";

import { FieldCard, MoneyRow, SelectRow, type Option } from "@/components/forms/fields";
import { Button } from "@/components/ui/button";
import type { FormState } from "@/lib/forms";

export function BudgetForm({
  action,
  options,
  amounts,
}: {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  options: Option[];
  amounts: Record<string, number>;
}) {
  const [state, submit, pending] = useActionState(action, {});
  const [category, setCategory] = useState("");
  const entered = state.values?.category === category ? state.values?.amount : undefined;
  return (
    <form action={submit} className="flex flex-col gap-2">
      <FieldCard>
        <SelectRow
          name="category"
          label="Categoría"
          options={options}
          onValueChange={setCategory}
          error={state.errors?.category}
        />
        <MoneyRow
          key={category}
          name="amount"
          label="Presupuesto recomendado"
          defaultValue={entered ?? amounts[category]}
          error={state.errors?.amount}
        />
      </FieldCard>
      <p className="px-1 text-xs text-muted-foreground">
        Guarda un presupuesto de 0 para quitarlo.
      </p>
      {state.message && (
        <p role="alert" className="px-1 text-sm text-gasto">
          {state.message}
        </p>
      )}
      <Button type="submit" disabled={pending}>
        {pending ? "Guardando…" : "Guardar presupuesto"}
      </Button>
    </form>
  );
}
