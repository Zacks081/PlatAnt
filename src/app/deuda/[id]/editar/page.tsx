import type { Metadata } from "next";
import { Suspense } from "react";

import { ConfirmDelete } from "@/components/movements/confirm-delete";
import { DebtForm } from "@/components/onboarding/forms";
import { ItemHeader, Screen, ScreenFallback } from "@/components/onboarding/screen";
import { DEBTS_PATH } from "@/lib/credit-card/paths";
import { formatIsoDate, todayInTimeZone } from "@/lib/dates";
import { debtPath } from "@/lib/debts/paths";
import { openDebt } from "@/lib/debts/page-data";

import { deleteDebt, saveDebt } from "../../../configuracion/actions";

export const metadata: Metadata = { title: "Editar deuda" };

export default function EditDebtPage({ params }: PageProps<"/deuda/[id]/editar">) {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <EditDebt params={params} />
    </Suspense>
  );
}

async function EditDebt({ params }: Pick<PageProps<"/deuda/[id]/editar">, "params">) {
  const { user, debt } = await openDebt(params);
  return (
    <Screen>
      <ItemHeader
        backHref={debtPath(debt.id)}
        title="Editar deuda"
        action={
          <ConfirmDelete
            action={deleteDebt.bind(null, debt.id, DEBTS_PATH)}
            title="¿Borrar esta deuda?"
            description={
              debt.payments.length > 0
                ? "La deuda se borra y la app ya no separa plata para ella. Los pagos que hiciste quedan como gastos y tu saldo no cambia. No se puede deshacer."
                : "La deuda se borra y la app ya no separa plata para ella. No se puede deshacer."
            }
          />
        }
      />
      <DebtForm
        action={saveDebt.bind(null, debt.id, DEBTS_PATH)}
        today={todayInTimeZone(user.timeZone)}
        askSplit={user.payFrequency === "biweekly"}
        initial={{
          originalAmount: debt.principal,
          name: debt.name,
          paymentType: debt.paymentType,
          dueDate: debt.dueDate && formatIsoDate(debt.dueDate),
          installmentAmount: debt.installment,
          paymentDay: debt.paymentDay,
          installmentsRemaining: debt.installmentsCount,
          monthlyRate: debt.monthlyRate,
          split: debt.split,
        }}
      />
    </Screen>
  );
}
