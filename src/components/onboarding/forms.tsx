"use client";

import { Plus } from "lucide-react";
import { useActionState, useState, type ReactNode } from "react";

import {
  DateRow,
  dayOptions,
  FieldCard,
  HeroMoney,
  MoneyRow,
  SegmentedRow,
  SelectRow,
  TextRow,
} from "@/components/forms/fields";
import { ItemList, Note, TotalLine } from "@/components/onboarding/screen";
import { Button } from "@/components/ui/button";
import { addDays, parseIsoDate, type CalendarDate } from "@/lib/dates";
import { installment } from "@/lib/credit-card/schedule";
import { emptyFormState, type FormState } from "@/lib/forms";
import { formatMoney } from "@/lib/money";
import { goalMonthlyContribution, type PayFrequency } from "@/lib/onboarding/estimate";
import { NEW_CATEGORY, shortDate } from "@/lib/onboarding/labels";
import { nextDueDate } from "@/lib/pockets/fixed";
import { cn } from "@/lib/utils";

/** Formularios del recorrido inicial. Los mismos sirven para editar desde Ajustes. */

type Action = (previous: FormState, formData: FormData) => Promise<FormState>;

/** Lo que el formulario muestra en un campo: lo último que se envió, o el valor guardado. */
function useForm(action: Action) {
  const [state, formAction, isPending] = useActionState(action, emptyFormState);
  const value = (name: string, saved: string | number | null | undefined = "") =>
    state.values?.[name] ?? (saved === null ? "" : String(saved));
  return { state, formAction, isPending, value, errors: state.errors ?? {} };
}

type ShellProps = {
  form: ReturnType<typeof useForm>;
  submitLabel: string;
  children: ReactNode;
};

/** El formulario con su botón principal pegado abajo y el mensaje de error general. */
function FormShell({ form, submitLabel, children }: ShellProps) {
  return (
    <form action={form.formAction} noValidate className="flex flex-1 flex-col gap-5">
      {children}
      <div className="mt-auto flex flex-col gap-3 pt-4">
        <p role="alert" className="px-1 text-sm text-gasto empty:hidden">
          {form.state.message}
        </p>
        <Button type="submit" size="lg" disabled={form.isPending} className="w-full">
          {form.isPending ? "Guardando…" : submitLabel}
        </Button>
      </div>
    </form>
  );
}

const SPLIT_OPTIONS = [
  { value: "first", label: "Primera quincena" },
  { value: "second", label: "Segunda quincena" },
  { value: "half", label: "Mitad y mitad" },
];

/** «Sale de»: de cuál pago se aparta la plata. Si se cobra una vez al mes, no se pregunta. */
function SplitField({
  form,
  ask,
  saved,
  onValueChange,
}: {
  form: ReturnType<typeof useForm>;
  ask: boolean;
  saved: string | undefined;
  onValueChange?: (split: string) => void;
}) {
  if (!ask) return <input type="hidden" name="split" value={saved ?? "half"} />;
  return (
    <SelectRow
      name="split"
      label="Sale de"
      options={SPLIT_OPTIONS}
      defaultValue={form.value("split", saved ?? "half")}
      onValueChange={onValueChange}
      error={form.errors.split}
    />
  );
}

/**
 * Lo que ya estaba separado para algo. Solo se pregunta en la configuración inicial
 * (`saved` es undefined fuera de ella).
 */
function SeparatedField({
  form,
  label,
  saved,
  note,
  tone = "apartado",
  onValueChange,
}: {
  form: ReturnType<typeof useForm>;
  label: string;
  saved: number | null | undefined;
  note: ReactNode;
  tone?: "apartado" | "libre";
  onValueChange?: (amount: number) => void;
}) {
  if (saved === undefined) return null;
  return (
    <>
      <FieldCard>
        <MoneyRow
          name="separated"
          label={label}
          tone={tone}
          defaultValue={form.value("separated", saved || "")}
          error={form.errors.separated}
          onValueChange={(amount) => onValueChange?.(amount ?? 0)}
        />
      </FieldCard>
      <Note>{note}</Note>
    </>
  );
}

/** Lo que falta para completar un pago, en pesos. */
const missing = (total: number | null, separated: number) =>
  formatMoney(Math.max(0, (total ?? 0) - separated));

// --- Paso 1: ingresos -------------------------------------------------------

type IncomeFormProps = {
  action: Action;
  submitLabel: string;
  initial: { monthlyIncome: number | null; payFrequency: PayFrequency; payDays: number[] };
  /** El último pago, solo en la configuración inicial: con él se abre la primera quincena. */
  firstPay?: { on: string; amount: number | null; today: CalendarDate };
};

export function IncomeForm({ action, submitLabel, initial, firstPay }: IncomeFormProps) {
  const form = useForm(action);
  const [frequency, setFrequency] = useState<string>(
    form.value("payFrequency", initial.payFrequency),
  );
  const isBiweekly = frequency === "biweekly";

  // Días que se muestran: los de un envío con error o los guardados, pero solo si son de la
  // misma forma de pago que está elegida; al cambiarla, se proponen los habituales.
  const submitted = form.state.values;
  const days =
    submitted && submitted.payFrequency === frequency
      ? [submitted.payDay1, submitted.payDay2]
      : frequency === initial.payFrequency
        ? initial.payDays.map(String)
        : isBiweekly
          ? ["15", "30"]
          : ["30"];

  return (
    <FormShell form={form} submitLabel={submitLabel}>
      <HeroMoney
        name="monthlyIncome"
        label="Ingreso mensual"
        tone="libre"
        defaultValue={form.value("monthlyIncome", initial.monthlyIncome)}
        error={form.errors.monthlyIncome}
      />
      <FieldCard>
        <SegmentedRow
          name="payFrequency"
          label="Te pagan"
          value={frequency}
          onChange={setFrequency}
          options={[
            { value: "biweekly", label: "Quincenal" },
            { value: "monthly", label: "Mensual" },
          ]}
        />
        {/* La «key» reinicia las listas al cambiar entre quincenal y mensual. */}
        <SelectRow
          key={`first-${frequency}`}
          name="payDay1"
          label={isBiweekly ? "Primer pago" : "Día de pago"}
          options={dayOptions("Día ")}
          layout="grid"
          defaultValue={days[0]}
          error={form.errors.payDay1}
        />
        {isBiweekly ? (
          <SelectRow
            key={`second-${frequency}`}
            name="payDay2"
            label="Segundo pago"
            options={dayOptions("Día ")}
            layout="grid"
            defaultValue={days[1] || "30"}
            error={form.errors.payDay2}
          />
        ) : (
          <input type="hidden" name="payDay2" value="" />
        )}
      </FieldCard>
      {firstPay && (
        <section className="flex flex-col gap-2.5">
          <h2 className="px-1 font-display text-lg font-semibold">Tu último pago</h2>
          <FieldCard>
            <DateRow
              name="firstPayOn"
              label="Llegó el"
              short
              min={addDays(firstPay.today, -62)}
              max={firstPay.today}
              defaultValue={form.value("firstPayOn", firstPay.on)}
              error={form.errors.firstPayOn}
            />
            <MoneyRow
              name="firstPayAmount"
              label="Valor"
              defaultValue={form.value("firstPayAmount", firstPay.amount)}
              error={form.errors.firstPayAmount}
            />
          </FieldCard>
        </section>
      )}
    </FormShell>
  );
}

// --- Paso 2: saldos de hoy --------------------------------------------------

type BalancesFormProps = {
  action: Action;
  submitLabel: string;
  initial: { account: number; cash: number };
};

export function BalancesForm({ action, submitLabel, initial }: BalancesFormProps) {
  const form = useForm(action);
  const [account, setAccount] = useState<number>(initial.account);
  const [cash, setCash] = useState<number>(initial.cash);

  return (
    <FormShell form={form} submitLabel={submitLabel}>
      <FieldCard>
        <MoneyRow
          name="account"
          label="En la cuenta"
          defaultValue={initial.account || ""}
          onValueChange={(amount) => setAccount(amount ?? 0)}
          error={form.errors.account}
        />
        <MoneyRow
          name="cash"
          label="En efectivo"
          defaultValue={initial.cash || ""}
          onValueChange={(amount) => setCash(amount ?? 0)}
          error={form.errors.cash}
        />
      </FieldCard>
      <TotalLine label="Tienes en total" amount={formatMoney(account + cash)} />
      <Note>No tiene que ser exacto. Más adelante puedes cuadrar el saldo cuando quieras.</Note>
    </FormShell>
  );
}

// --- Paso 3: un gasto fijo --------------------------------------------------

type FixedExpenseFormProps = {
  action: Action;
  /** Si se cobra por quincena, se pregunta de cuál sale. */
  askSplit: boolean;
  /** Con tarjeta registrada se puede elegir que se pague con ella (cobro automático). */
  hasCard: boolean;
  initial?: {
    amount: number;
    name: string;
    dueDay: number;
    split: string;
    paidWith: string;
    parts: string;
  };
  /** Lo que ya tenía separado; undefined fuera de la configuración inicial. */
  separated?: number | null;
  today: CalendarDate;
};

const PAID_WITH_OPTIONS = [
  { value: "account", label: "Cuenta" },
  { value: "credit_card", label: "Tarjeta" },
];

const PARTS_OPTIONS = [
  { value: "one", label: "Todo junto" },
  { value: "two", label: "Por mitades" },
];

export function FixedExpenseForm({
  action,
  askSplit,
  hasCard,
  initial,
  separated,
  today,
}: FixedExpenseFormProps) {
  const form = useForm(action);
  const [paidWith, setPaidWith] = useState(form.value("paidWith", initial?.paidWith ?? "account"));
  const [dueDay, setDueDay] = useState(form.value("dueDay", initial?.dueDay ?? 30));
  const [split, setSplit] = useState(form.value("split", initial?.split ?? "half"));
  const [parts, setParts] = useState(form.value("parts", initial?.parts ?? "one"));
  const [amount, setAmount] = useState<number | null>(initial?.amount ?? null);
  const [saved, setSaved] = useState<number>(separated ?? 0);
  const onCard = hasCard && paidWith === "credit_card";
  const onboarding = separated !== undefined;
  // La mitad de cada quincena puede ser para guardar hasta el día de pago o para pagarla ya.
  const askParts = askSplit && split === "half" && !onCard;
  const byParts = askParts && parts === "two";

  return (
    <FormShell form={form} submitLabel="Guardar">
      <HeroMoney
        name="amount"
        label="Valor mensual"
        tone="gasto"
        defaultValue={form.value("amount", initial?.amount)}
        error={form.errors.amount}
        onValueChange={setAmount}
      />
      <FieldCard>
        <TextRow
          name="name"
          label="Nombre"
          placeholder="Arriendo, internet…"
          maxLength={60}
          defaultValue={form.value("name", initial?.name)}
          error={form.errors.name}
        />
        {byParts ? (
          <input type="hidden" name="dueDay" value={dueDay} />
        ) : (
          <SelectRow
            name="dueDay"
            label="Día de pago"
            options={dayOptions("Día ")}
            layout="grid"
            defaultValue={dueDay}
            onValueChange={setDueDay}
            error={form.errors.dueDay}
          />
        )}
        {hasCard ? (
          <SegmentedRow
            name="paidWith"
            label="Se paga con"
            options={PAID_WITH_OPTIONS}
            value={paidWith}
            onChange={setPaidWith}
          />
        ) : (
          <input type="hidden" name="paidWith" value="account" />
        )}
        <SplitField form={form} ask={askSplit} saved={initial?.split} onValueChange={setSplit} />
        {askParts ? (
          <SegmentedRow
            name="parts"
            label="Lo pagas"
            options={PARTS_OPTIONS}
            value={parts}
            onChange={setParts}
          />
        ) : (
          <input type="hidden" name="parts" value="" />
        )}
      </FieldCard>
      {byParts && (
        <Note>
          Pagas {amount ? formatMoney(Math.ceil(amount / 2)) : "la mitad"} con cada pago que
          recibes. La app te lo separa apenas te pagan y te lo recuerda antes del siguiente pago.
        </Note>
      )}
      <SeparatedField
        form={form}
        label="Ya tienes separado"
        saved={separated}
        onValueChange={setSaved}
        note={`¿Ya guardaste plata para este gasto? Ponla aquí: se suma a lo que tienes y no cuenta como libre.${
          amount
            ? byParts
              ? ` Para la mitad de esta quincena te faltan ${missing(Math.ceil(amount / 2), saved)}.`
              : ` Para el pago del ${shortDate(nextDueDate(today, Number(dueDay)))} te faltan ${missing(amount, saved)}.`
            : ""
        }`}
      />
      {onCard ? (
        <Note>
          Cada día {dueDay} la app anota sola la compra en la tarjeta, a 1 cuota. Lo que tenías
          separado para este gasto pasa a la cuota de la tarjeta: no tienes que registrar nada.
        </Note>
      ) : (
        askSplit &&
        !onboarding &&
        !byParts && (
          <Note>
            Como te pagan dos veces al mes, dinos con cuál de los dos pagos cubres este gasto. Si lo
            cubres con los dos, elige «Mitad y mitad».
          </Note>
        )
      )}
    </FormShell>
  );
}

// --- Paso 4: tarjeta de crédito ---------------------------------------------

type CardFormProps = {
  action: Action;
  submitLabel: string;
  initial: { statementDay: number; paymentDay: number; monthlyRate: string; split: string };
  /** Si se cobra por quincena, se pregunta de cuál sale el pago. */
  askSplit: boolean;
  plans: { href: string; name: string; detail: string; amount: string }[];
  /** Lo que se debe en total, ya con formato; `null` si todavía no hay nada. */
  debtTotal: string | null;
  /** Lo que ya tenía separado para el pago; undefined fuera de la configuración inicial. */
  separated?: number | null;
  /** El próximo pago de la tarjeta, ya con formato; null si no se debe nada. */
  nextPayment?: { on: string; amount: string } | null;
};

export function CardForm({
  action,
  submitLabel,
  initial,
  askSplit,
  plans,
  debtTotal,
  separated,
  nextPayment,
}: CardFormProps) {
  const form = useForm(action);
  const onboarding = separated !== undefined;

  return (
    <FormShell form={form} submitLabel={submitLabel}>
      <FieldCard>
        <SelectRow
          name="statementDay"
          label="Día de corte"
          options={dayOptions("Día ")}
          layout="grid"
          defaultValue={form.value("statementDay", initial.statementDay)}
          error={form.errors.statementDay}
        />
        <SelectRow
          name="paymentDay"
          label="Día de pago"
          options={dayOptions("Día ")}
          layout="grid"
          defaultValue={form.value("paymentDay", initial.paymentDay)}
          error={form.errors.paymentDay}
        />
        <TextRow
          name="monthlyRate"
          label="Interés mensual"
          placeholder="Opcional"
          inputMode="decimal"
          maxLength={5}
          suffix="%"
          defaultValue={form.value("monthlyRate", initial.monthlyRate)}
          error={form.errors.monthlyRate}
        />
        <SplitField form={form} ask={askSplit} saved={initial.split} />
      </FieldCard>

      <section className="flex flex-col gap-2.5">
        <h2 className="px-1 font-display text-lg font-semibold">Lo que debes en la tarjeta</h2>
        <ItemList items={plans} />
        {/* Guarda la tarjeta y abre el formulario para agregar. */}
        <Button
          type="submit"
          name="intent"
          value="add-plan"
          variant="outline"
          disabled={form.isPending}
          className="h-12 w-full"
        >
          <Plus aria-hidden="true" className="size-[18px]" />
          Agregar compra, avance o plan
        </Button>
      </section>

      {!onboarding && debtTotal && <TotalLine label="Debes en total" amount={debtTotal} />}
      <SeparatedField
        form={form}
        label="Separado para el pago"
        saved={separated}
        note={
          nextPayment
            ? `El próximo pago es el ${nextPayment.on}, de unos ${nextPayment.amount}. Si ya guardaste plata para él, ponla aquí. La app no la cuenta como plata para gastar.`
            : "Si ya guardaste plata para el próximo pago, ponla aquí. La app no la cuenta como plata para gastar."
        }
      />
      {!onboarding && (
        <Note>
          A cada cuota le sumamos el interés del mes. Si no sabes cuánto te cobran, déjalo vacío y
          usamos 3 %.
        </Note>
      )}
    </FormShell>
  );
}

type PlanFormProps = {
  action: Action;
  initial?: { principal: number; name: string; kind: string; installmentsCount: number };
  /** La tasa mensual de la tarjeta, para estimar las cuotas con su interés. */
  rate: { monthly: number; estimated: boolean };
};

export function PlanForm({ action, initial, rate }: PlanFormProps) {
  const form = useForm(action);
  const [principal, setPrincipal] = useState<number | null>(initial?.principal ?? null);
  const [kind, setKind] = useState<string>(form.value("kind", initial?.kind ?? "purchase"));
  const [count, setCount] = useState<string>(
    form.value("installmentsCount", initial?.installmentsCount),
  );
  const plan = {
    kind: kind === "advance" ? ("advance" as const) : ("purchase" as const),
    principal: principal ?? 0,
    installmentsCount: Number(count),
  };
  const valid =
    plan.principal > 0 && Number.isInteger(plan.installmentsCount) && plan.installmentsCount > 0;
  const first = valid ? installment(plan, 1, rate.monthly) : 0;
  const last = valid ? installment(plan, plan.installmentsCount, rate.monthly) : 0;
  const rateLabel = `${rate.monthly.toLocaleString("es-CO")} % mensual${rate.estimated ? " (estimado)" : ""}`;

  return (
    <FormShell form={form} submitLabel="Guardar">
      <HeroMoney
        name="principal"
        label="Lo que falta por pagar"
        tone="gasto"
        defaultValue={form.value("principal", initial?.principal)}
        error={form.errors.principal}
        onValueChange={setPrincipal}
      />
      <FieldCard>
        <TextRow
          name="name"
          label="Nombre"
          placeholder="Celular, avance…"
          maxLength={60}
          defaultValue={form.value("name", initial?.name)}
          error={form.errors.name}
        />
        <SelectRow
          name="kind"
          label="Fue"
          options={[
            { value: "purchase", label: "Compra" },
            { value: "advance", label: "Avance" },
          ]}
          defaultValue={form.value("kind", initial?.kind ?? "purchase")}
          error={form.errors.kind}
          onValueChange={setKind}
        />
        <TextRow
          name="installmentsCount"
          label="Cuotas que faltan"
          placeholder="0"
          inputMode="numeric"
          maxLength={3}
          defaultValue={form.value("installmentsCount", initial?.installmentsCount)}
          error={form.errors.installmentsCount}
          onValueChange={setCount}
        />
      </FieldCard>
      {valid && (
        <p aria-live="polite" className="px-1 text-[13px] text-muted-foreground">
          {first === last ? (
            <>
              Cuota de unos{" "}
              <span className="font-semibold text-foreground">{formatMoney(first)}</span>
            </>
          ) : (
            <>
              Primera cuota de unos{" "}
              <span className="font-semibold text-foreground">{formatMoney(first)}</span> y la
              última de unos {formatMoney(last)}
            </>
          )}
          {plan.kind === "advance" || plan.installmentsCount > 1
            ? `, con el interés de ${rateLabel}.${first === last ? "" : " Bajan porque el interés se cobra sobre lo que falta."}`
            : ", sin intereses."}
        </p>
      )}
      <Note>
        Arriba va lo que todavía debes, no lo que costó. Si lo pagas de una sola vez, pon 1 cuota.
        Lo que la tarjeta te cobra cada mes, como una aplicación, va en tus gastos fijos con «Se
        paga con: tarjeta».
      </Note>
    </FormShell>
  );
}

// --- Paso 5: una deuda ------------------------------------------------------

type DebtFormProps = {
  action: Action;
  today: CalendarDate;
  /** Si se cobra por quincena, se pregunta de cuál sale la cuota. */
  askSplit: boolean;
  initial?: {
    originalAmount: number;
    name: string;
    paymentType: string;
    dueDate: string | null;
    installmentAmount: number;
    paymentDay: number;
    installmentsRemaining: number;
    monthlyRate: number | null;
    split: string;
  };
  /** Lo que ya tenía separado para la cuota; undefined fuera de la configuración inicial. */
  separated?: number | null;
};

export function DebtForm({ action, today, askSplit, initial, separated }: DebtFormProps) {
  const form = useForm(action);
  const [paymentType, setPaymentType] = useState<string>(
    form.value("paymentType", initial?.paymentType ?? "monthly"),
  );
  const isSingle = paymentType === "single";
  // Los datos de la mensualidad solo se muestran si la deuda guardada era de mensualidad.
  const monthly = initial?.paymentType === "monthly" ? initial : undefined;
  // Para la nota de lo separado: cuánto y cuándo es el próximo pago.
  const [total, setTotal] = useState<number | null>(initial?.originalAmount ?? null);
  const [fee, setFee] = useState<number | null>(monthly?.installmentAmount ?? null);
  const [day, setDay] = useState<string>(form.value("paymentDay", monthly?.paymentDay ?? 30));
  const [dueDate, setDueDate] = useState<string>(form.value("dueDate", initial?.dueDate));
  const [saved, setSaved] = useState<number>(separated ?? 0);
  const nextOn = isSingle ? parseIsoDate(dueDate) : nextDueDate(today, Number(day));
  const nextAmount = isSingle ? total : fee;

  return (
    <FormShell form={form} submitLabel="Guardar">
      <HeroMoney
        name="originalAmount"
        label="Total que debes"
        tone="gasto"
        defaultValue={form.value("originalAmount", initial?.originalAmount)}
        error={form.errors.originalAmount}
        onValueChange={setTotal}
      />
      <FieldCard>
        <TextRow
          name="name"
          label="Nombre"
          placeholder="Préstamo, crédito del banco…"
          maxLength={60}
          defaultValue={form.value("name", initial?.name)}
          error={form.errors.name}
        />
        <SegmentedRow
          name="paymentType"
          label="La pagas"
          value={paymentType}
          onChange={setPaymentType}
          options={[
            { value: "single", label: "De una vez" },
            { value: "monthly", label: "Por cuotas" },
          ]}
        />
        {isSingle ? (
          <>
            {/* Los campos ocultos van primero: al final dejarían una línea de más. */}
            <input type="hidden" name="installmentAmount" value="" />
            <input type="hidden" name="paymentDay" value="" />
            <input type="hidden" name="installmentsRemaining" value="" />
            <input type="hidden" name="split" value="half" />
            <DateRow
              name="dueDate"
              label="Fecha de pago"
              min={today}
              max={{ year: today.year + 10, month: 12, day: 31 }}
              defaultValue={form.value("dueDate", initial?.dueDate)}
              error={form.errors.dueDate}
              onValueChange={setDueDate}
            />
          </>
        ) : (
          <>
            <input type="hidden" name="dueDate" value="" />
            <MoneyRow
              name="installmentAmount"
              label="Cuota mensual"
              defaultValue={form.value("installmentAmount", monthly?.installmentAmount)}
              error={form.errors.installmentAmount}
              onValueChange={setFee}
            />
            <TextRow
              name="installmentsRemaining"
              label="Cuotas que faltan"
              placeholder="0"
              inputMode="numeric"
              maxLength={3}
              defaultValue={form.value("installmentsRemaining", monthly?.installmentsRemaining)}
              error={form.errors.installmentsRemaining}
            />
            <TextRow
              name="monthlyRate"
              label="Interés mensual"
              placeholder="Opcional"
              inputMode="decimal"
              maxLength={5}
              suffix="%"
              defaultValue={form.value(
                "monthlyRate",
                monthly?.monthlyRate?.toLocaleString("es-CO") ?? "",
              )}
              error={form.errors.monthlyRate}
            />
            <SelectRow
              name="paymentDay"
              label="Día de pago"
              options={dayOptions("Día ")}
              layout="grid"
              defaultValue={form.value("paymentDay", monthly?.paymentDay ?? 30)}
              error={form.errors.paymentDay}
              onValueChange={setDay}
            />
            <SplitField form={form} ask={askSplit} saved={monthly?.split} />
          </>
        )}
      </FieldCard>
      <SeparatedField
        form={form}
        label={isSingle ? "Separado para el pago" : "Separado para la cuota"}
        saved={separated}
        onValueChange={setSaved}
        note={`Si ya separaste algo para ${isSingle ? "el pago" : "la próxima cuota"}${
          nextOn ? ` (${shortDate(nextOn)})` : ""
        }, ponlo aquí.${nextAmount ? ` Te faltarían ${missing(nextAmount, saved)}.` : ""}`}
      />
    </FormShell>
  );
}

// --- Paso 6: una meta -------------------------------------------------------

type GoalFormProps = {
  action: Action;
  today: CalendarDate;
  payFrequency: PayFrequency;
  initial?: {
    targetAmount: number;
    name: string;
    targetDate: string | null;
    contribution: number | null;
    split: string;
  };
  /** Lo que ya llevaba ahorrado; undefined fuera de la configuración inicial. */
  separated?: number | null;
};

/** Una meta lleva fecha, aporte fijo o las dos cosas. */
export function GoalForm({ action, today, payFrequency, initial, separated }: GoalFormProps) {
  const form = useForm(action);
  const [amount, setAmount] = useState<number | null>(initial?.targetAmount ?? null);
  const [date, setDate] = useState<string>(form.value("targetDate", initial?.targetDate));
  const [contribution, setContribution] = useState<number | null>(initial?.contribution ?? null);
  const [split, setSplit] = useState<string>(form.value("split", initial?.split ?? "half"));
  // Cambiar la llave vuelve a montar el selector de fecha, ya vacío.
  const [dateKey, setDateKey] = useState(0);

  const target = parseIsoDate(date);
  const askSplit = payFrequency === "biweekly";
  // Con el valor y la fecha ya se sabe cuánto apartar al mes.
  const monthly =
    amount && target ? goalMonthlyContribution({ targetAmount: amount, target, today }) : null;
  const unit = askSplit && split === "half" ? "por quincena" : "al mes";
  const onboarding = separated !== undefined;
  const [saved, setSaved] = useState<number>(separated ?? 0);
  // Lo que falta, y cuánto sería por quincena (o al mes) para llegar a tiempo.
  const left = Math.max(0, (amount ?? 0) - saved);
  const leftMonthly =
    left > 0 && target ? goalMonthlyContribution({ targetAmount: left, target, today }) : null;
  const perPay =
    contribution ?? (leftMonthly === null ? null : Math.ceil(leftMonthly / (askSplit ? 2 : 1)));
  const perPayUnit = contribution !== null ? unit : askSplit ? "por quincena" : "al mes";

  return (
    <FormShell form={form} submitLabel="Guardar">
      <HeroMoney
        name="targetAmount"
        label="Valor de la meta"
        tone="libre"
        defaultValue={form.value("targetAmount", initial?.targetAmount)}
        onValueChange={setAmount}
        error={form.errors.targetAmount}
      />
      <FieldCard>
        <TextRow
          name="name"
          label="Nombre"
          placeholder="Viaje, moto, colchón…"
          maxLength={60}
          defaultValue={form.value("name", initial?.name)}
          error={form.errors.name}
        />
        <DateRow
          key={dateKey}
          name="targetDate"
          label="Para cuándo"
          min={today}
          max={{ year: today.year + 10, month: 12, day: 31 }}
          defaultValue={date}
          onValueChange={setDate}
          error={form.errors.targetDate}
        />
        <MoneyRow
          name="contribution"
          label="Aporte fijo"
          placeholder="Opcional"
          defaultValue={form.value("contribution", initial?.contribution)}
          onValueChange={setContribution}
          error={form.errors.contribution}
        />
      </FieldCard>
      {!onboarding && (
        <div className="-mt-1 flex items-start justify-between gap-3">
          <Note>
            Ponle fecha, un aporte fijo o las dos cosas. Sin aporte fijo, la app te lo sugiere.
          </Note>
          {target && (
            <button
              type="button"
              onClick={() => {
                setDate("");
                setDateKey((key) => key + 1);
              }}
              className="h-11 shrink-0 rounded-full px-2 text-sm font-semibold text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              Quitar la fecha
            </button>
          )}
        </div>
      )}

      <SeparatedField
        form={form}
        label="Ya llevas ahorrado"
        tone="libre"
        saved={separated}
        onValueChange={setSaved}
        note={`Lo que ya tienes guardado para esta meta: queda en su bolsillo y no cuenta como libre.${
          left > 0
            ? ` Te faltan ${formatMoney(left)}${perPay ? `: unos ${formatMoney(perPay)} ${perPayUnit}` : ""}.`
            : ""
        }`}
      />

      <input type="hidden" name="split" value={askSplit ? split : "half"} />
      {!onboarding && (contribution !== null || monthly !== null) && (
        <section className="flex flex-col gap-3.5 rounded-[24px] bg-card p-5">
          <p className="flex items-baseline justify-between gap-3">
            <span className="text-muted-foreground">
              {contribution !== null ? `Aportas ${unit}` : "Al mes serían"}
            </span>
            <span className="font-display text-[22px] font-bold tracking-[-0.02em] tabular-nums">
              {formatMoney(contribution ?? monthly!)}
            </span>
          </p>
          {askSplit && (
            <div className="flex flex-col gap-2.5 border-t border-border pt-3.5">
              <p id="goal-split-label" className="text-muted-foreground">
                Este ahorro quieres sacarlo de:
              </p>
              <div
                role="radiogroup"
                aria-labelledby="goal-split-label"
                className="flex flex-wrap gap-2"
              >
                {SPLIT_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={split === option.value}
                    onClick={() => setSplit(option.value)}
                    className={cn(
                      "flex h-10 items-center rounded-full px-4 font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                      split === option.value
                        ? "bg-foreground text-background"
                        : "bg-background text-muted-foreground",
                    )}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              {form.errors.split && <p className="text-[13px] text-gasto">{form.errors.split}</p>}
            </div>
          )}
        </section>
      )}
    </FormShell>
  );
}

// --- Paso 7: presupuestos ---------------------------------------------------

type BudgetFormProps = {
  action: Action;
  /** Las categorías que se pueden elegir: las que no tienen presupuesto y la que se edita. */
  categories: { id: string; name: string }[];
  initial?: { categoryId: string; amount: number };
  /** «por quincena» o «al mes». */
  period: string;
};

const ANT_OPTIONS = [
  { value: "false", label: "No" },
  { value: "true", label: "Sí" },
];

/** El presupuesto de una categoría, que puede ser una nueva. */
export function BudgetForm({ action, categories, initial, period }: BudgetFormProps) {
  const form = useForm(action);
  const [categoryId, setCategoryId] = useState(form.value("categoryId", initial?.categoryId));
  const [isAnt, setIsAnt] = useState(form.value("isAnt", "false"));
  const isNew = categoryId === NEW_CATEGORY;

  return (
    <FormShell form={form} submitLabel="Guardar">
      <HeroMoney
        name="amount"
        label={`Presupuesto ${period}`}
        tone="libre"
        defaultValue={form.value("amount", initial?.amount)}
        error={form.errors.amount}
      />
      <FieldCard>
        <SelectRow
          name="categoryId"
          label="Categoría"
          options={categories.map((category) => ({ value: category.id, label: category.name }))}
          action={{ value: NEW_CATEGORY, label: "Nueva categoría" }}
          defaultValue={categoryId}
          onValueChange={setCategoryId}
          error={form.errors.categoryId}
        />
        {isNew && (
          <>
            <TextRow
              name="newName"
              label="Nombre"
              placeholder="Mascotas, regalos…"
              maxLength={40}
              defaultValue={form.value("newName")}
              error={form.errors.newName}
            />
            <SegmentedRow
              name="isAnt"
              label="Gasto hormiga"
              options={ANT_OPTIONS}
              value={isAnt}
              onChange={setIsAnt}
            />
          </>
        )}
      </FieldCard>
      {!isNew && <input type="hidden" name="newName" value="" />}
      {!isNew && <input type="hidden" name="isAnt" value="false" />}
      <Note>
        {isNew
          ? "La categoría queda creada para tus gastos, con este presupuesto. Los gastos hormiga son los pequeños que se repiten sin que lo notes."
          : `Lo máximo que quieres gastar en esta categoría ${period === "al mes" ? "cada mes" : "cada quincena"}.`}
      </Note>
    </FormShell>
  );
}

// --- Resumen: ajustar lo separado --------------------------------------------

type SeparatedRowProps = {
  action: Action;
  kind: "fixed" | "goal" | "card" | "debt";
  id: string;
  label: string;
  amount: number;
};

/**
 * Una fila del reparto del resumen: al cambiar el valor y salir del campo se guarda, y el
 * resumen se vuelve a calcular.
 */
export function SeparatedRow({ action, kind, id, label, amount }: SeparatedRowProps) {
  const form = useForm(action);
  const [value, setValue] = useState<number>(amount);

  return (
    <form
      action={form.formAction}
      noValidate
      onBlur={(event) => {
        if (value !== amount && !form.isPending) event.currentTarget.requestSubmit();
      }}
    >
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="id" value={id} />
      <MoneyRow
        name="separated"
        label={label}
        tone="apartado"
        defaultValue={form.value("separated", amount || "")}
        error={form.errors.separated ?? form.state.message}
        onValueChange={(next) => setValue(next ?? 0)}
      />
    </form>
  );
}
