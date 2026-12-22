"use client";

import { useActionState } from "react";

import { FieldCard, MoneyRow } from "@/components/forms/fields";
import { Button } from "@/components/ui/button";
import type { FormState } from "@/lib/forms";

/** El valor límite de un gasto hormiga. */
export function AntThresholdForm({
  action,
  threshold,
  help,
}: {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  threshold: number;
  help: string;
}) {
  const [state, submit, pending] = useActionState(action, {});
  return (
    <form action={submit} className="flex flex-col gap-2.5">
      <FieldCard>
        <MoneyRow
          name="threshold"
          label="Compras de hasta"
          defaultValue={state.values?.threshold ?? threshold}
          error={state.errors?.threshold}
        />
      </FieldCard>
      <p className="px-1 text-[13px] text-muted-foreground">{help}</p>
      {state.message && (
        <p role="alert" className="px-1 text-sm text-gasto">
          {state.message}
        </p>
      )}
      <Button type="submit" size="lg" disabled={pending} className="mt-2">
        {pending ? "Guardando…" : "Guardar"}
      </Button>
    </form>
  );
}
