"use client";

import { useActionState, useState } from "react";

import {
  DateRow,
  FieldCard,
  HeroMoney,
  MoneyRow,
  SelectRow,
  StepperRow,
  TextRow,
  type Option,
} from "@/components/forms/fields";
import { Button } from "@/components/ui/button";
import { appConfig } from "@/config/app";
import { installment, paidBillShortfall, type Card } from "@/lib/credit-card/schedule";
import { formatIsoDate, parseIsoDate, type CalendarDate } from "@/lib/dates";
import { emptyFormState, type FormState } from "@/lib/forms";
import { formatMoney } from "@/lib/money";

type MovementFormProps = {
  action: (previous: FormState, formData: FormData) => Promise<FormState>;
  kind: "expense" | "income";
  categories: Option[];
  /** La categoría «Otros»: al elegirla se puede escribir una categoría nueva. */
  otherCategoryId: string | null;
  pockets: Option[];
  /** El bolsillo de la tarjeta: al elegirlo se pregunta a cuántas cuotas. */
  cardPocketId: string | null;
  /** El interés mensual de la tarjeta, en porcentaje, y si es el estimado. */
  cardRate: { monthly: number; estimated: boolean } | null;
  /** La tarjeta con sus pagos: avisa si una compra entra en una cuota que ya se pagó. */
  card?: Pick<Card, "terms" | "items" | "payments"> | null;
  today: CalendarDate;
  /** Primera fecha que se puede elegir. */
  minDate: CalendarDate;
  initial: {
    amount?: number;
    categoryId?: string;
    pocketId?: string;
    date: string;
    description?: string;
    installments?: number;
  };
  /** Al registrar uno nuevo, el teclado numérico se abre solo. */
  autoFocus: boolean;
};

/** Formulario de un gasto o un ingreso: el valor arriba y los demás datos en una tarjeta. */
export function MovementForm({
  action,
  kind,
  categories,
  otherCategoryId,
  pockets,
  cardPocketId,
  cardRate,
  card = null,
  today,
  minDate,
  initial,
  autoFocus,
}: MovementFormProps) {
  const [state, formAction, isPending] = useActionState(action, emptyFormState);
  const value = (name: string, saved: string | number | undefined = "") =>
    state.values?.[name] ?? String(saved);
  const errors = state.errors ?? {};
  const [categoryId, setCategoryId] = useState(value("categoryId", initial.categoryId));
  const [pocketId, setPocketId] = useState(value("pocketId", initial.pocketId));
  const isExpense = kind === "expense";
  const isCard = isExpense && cardPocketId !== null && pocketId === cardPocketId;
  const [amount, setAmount] = useState<number | null>(initial.amount ?? null);
  const [installments, setInstallments] = useState(
    value("installments", initial.installments ?? 1),
  );
  const [date, setDate] = useState(value("date", initial.date));
  const purchaseOn = parseIsoDate(date);
  const late =
    isCard && card && amount && purchaseOn
      ? paidBillShortfall(card, {
          principal: amount,
          installmentsCount: Number(installments) || 1,
          startsOn: purchaseOn,
        })
      : null;

  return (
    <form action={formAction} noValidate className="flex flex-1 flex-col gap-5">
      <HeroMoney
        name="amount"
        label={isExpense ? "Valor del gasto" : "Valor del ingreso"}
        tone={isExpense ? "gasto" : "libre"}
        defaultValue={value("amount", initial.amount)}
        error={errors.amount}
        onValueChange={setAmount}
        autoFocus={autoFocus}
      />
      <FieldCard>
        <SelectRow
          name="categoryId"
          label="Categoría"
          options={categories}
          defaultValue={categoryId}
          onValueChange={setCategoryId}
          error={errors.categoryId}
        />
        {otherCategoryId !== null && categoryId === otherCategoryId ? (
          <TextRow
            name="newCategory"
            label="Nombre de la categoría"
            placeholder="Opcional"
            maxLength={40}
            defaultValue={value("newCategory")}
            error={errors.newCategory}
          />
        ) : (
          <input type="hidden" name="newCategory" value="" />
        )}
        <SelectRow
          name="pocketId"
          label={isExpense ? "Sale de" : "Entra a"}
          options={pockets}
          defaultValue={pocketId}
          onValueChange={setPocketId}
          error={errors.pocketId}
        />
        {isCard ? (
          <StepperRow
            name="installments"
            label="Cuotas"
            value={installments}
            onChange={setInstallments}
            min={1}
            max={120}
            error={errors.installments}
          />
        ) : (
          <input type="hidden" name="installments" value="" />
        )}
        <DateRow
          name="date"
          label="Fecha"
          min={minDate}
          max={today}
          defaultValue={value("date", initial.date)}
          error={errors.date}
          onValueChange={setDate}
        />
        <TextRow
          name="description"
          label="Descripción"
          placeholder="Opcional"
          maxLength={140}
          defaultValue={value("description", initial.description)}
          error={errors.description}
        />
      </FieldCard>
      {isCard && (
        <p className="px-1 text-[13px] text-muted-foreground">
          {installmentsHint(amount, Number(installments) || 1, cardRate)}
        </p>
      )}
      {late && (
        <p role="status" className="-mt-2 px-1 text-[13px] text-apartado">
          Ojo: por su fecha, esta compra entra en la cuota que ya pagaste el {dayMonth(late.paidOn)}{" "}
          y con ella faltarían {formatMoney(late.short)}. Si le pagaste eso al banco, corrige el
          valor de ese pago.
        </p>
      )}

      <div className="mt-auto flex flex-col gap-3 pt-4">
        <p role="alert" className="px-1 text-sm text-gasto empty:hidden">
          {state.message}
        </p>
        {/* Ya dijo que no es el pago de un gasto fijo: no se vuelve a preguntar. */}
        {state.ask?.name !== "fixed" && state.values?.fixed === "no" && (
          <input type="hidden" name="fixed" value="no" />
        )}
        {state.ask ? (
          <div
            role="alert"
            className="flex flex-col gap-3 rounded-[24px] border border-estado-regular-borde bg-estado-regular-fondo p-5"
          >
            <p className="font-semibold text-foreground">{state.ask.question}</p>
            <p className="text-sm text-estado-regular-texto">{state.ask.hint}</p>
            <Button
              type="submit"
              name={state.ask.name}
              value={state.ask.yes.value}
              size="lg"
              disabled={isPending}
              className="w-full"
            >
              {state.ask.yes.label}
            </Button>
            <Button
              type="submit"
              name={state.ask.name}
              value={state.ask.no.value}
              variant="outline"
              size="lg"
              disabled={isPending}
              className="w-full"
            >
              {state.ask.no.label}
            </Button>
          </div>
        ) : (
          <Button type="submit" size="lg" disabled={isPending} className="w-full">
            {isPending ? "Guardando…" : "Guardar"}
          </Button>
        )}
      </div>
    </form>
  );
}

/** «14 de diciembre». */
const dayMonth = (date: CalendarDate) =>
  new Date(`${formatIsoDate(date)}T12:00:00Z`).toLocaleDateString(appConfig.defaults.locale, {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });

/** Cuánto queda cada cuota de una compra con tarjeta, en palabras. */
function installmentsHint(
  amount: number | null,
  count: number,
  rate: { monthly: number; estimated: boolean } | null,
): string {
  if (count === 1) {
    return "Con 1 cuota la pagas completa en el próximo pago de la tarjeta, sin intereses. Se separa desde tu próxima quincena.";
  }
  const monthly = rate?.monthly ?? 0;
  const first = amount
    ? installment({ kind: "purchase", principal: amount, installmentsCount: count }, 1, monthly)
    : null;
  const interest = `${monthly} %${rate?.estimated ? " estimado" : ""}`;
  return `${first ? `La primera cuota es de unos ${formatMoney(first)} y van bajando` : "Cada cuota es una parte de la compra"}, con el interés de la tarjeta (${interest} al mes). Se separan solas desde tu próxima quincena.`;
}

type TransferFormProps = {
  action: (previous: FormState, formData: FormData) => Promise<FormState>;
  /** Retiro: de la cuenta al efectivo. Consignación: del efectivo a la cuenta. */
  direction: "withdrawal" | "deposit";
  today: CalendarDate;
  minDate: CalendarDate;
  initial: { amount?: number; date: string; description?: string; fee?: number | null };
  autoFocus: boolean;
};

/** Retiro o consignación: plata que cambia de bolsillo. No es gasto ni ingreso. */
export function TransferForm({
  action,
  direction,
  today,
  minDate,
  initial,
  autoFocus,
}: TransferFormProps) {
  const [state, formAction, isPending] = useActionState(action, emptyFormState);
  const value = (name: string, saved: string | number | undefined = "") =>
    state.values?.[name] ?? String(saved);
  const errors = state.errors ?? {};
  const [from, to] = direction === "withdrawal" ? ["Cuenta", "Efectivo"] : ["Efectivo", "Cuenta"];

  return (
    <form action={formAction} noValidate className="flex flex-1 flex-col gap-5">
      <HeroMoney
        name="amount"
        label={direction === "withdrawal" ? "Valor del retiro" : "Valor de la consignación"}
        tone="neutral"
        defaultValue={value("amount", initial.amount)}
        error={errors.amount}
        autoFocus={autoFocus}
      />
      <FieldCard>
        <div className="flex min-h-14 items-center justify-between gap-3">
          <span className="text-muted-foreground">Sale de</span>
          <span className="font-semibold">{from}</span>
        </div>
        <div className="flex min-h-14 items-center justify-between gap-3">
          <span className="text-muted-foreground">Entra a</span>
          <span className="font-semibold">{to}</span>
        </div>
        {direction === "withdrawal" && (
          <MoneyRow
            name="fee"
            label="Costo del retiro"
            defaultValue={value("fee", initial.fee ?? "")}
            error={errors.fee}
          />
        )}
        <DateRow
          name="date"
          label="Fecha"
          min={minDate}
          max={today}
          defaultValue={value("date", initial.date)}
          error={errors.date}
        />
        <TextRow
          name="description"
          label="Descripción"
          placeholder="Opcional"
          maxLength={140}
          defaultValue={value("description", initial.description)}
          error={errors.description}
        />
      </FieldCard>
      <p className="px-1 text-[13px] text-muted-foreground">
        {direction === "withdrawal"
          ? "Un retiro no es un gasto: la plata solo pasa de tu cuenta a tu billetera. Si el cajero te cobró, escribe el costo: ese sí se guarda como gasto."
          : "Una consignación no es un ingreso: la plata solo pasa de tu billetera a tu cuenta."}
      </p>

      <div className="mt-auto flex flex-col gap-3 pt-4">
        <p role="alert" className="px-1 text-sm text-gasto empty:hidden">
          {state.message}
        </p>
        <Button type="submit" size="lg" disabled={isPending} className="w-full">
          {isPending ? "Guardando…" : "Guardar"}
        </Button>
      </div>
    </form>
  );
}
