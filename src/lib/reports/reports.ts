import { addMonths, formatYearMonth, lastDayOfMonthIso, type YearMonth } from "@/lib/dates";
import { FEES_CATEGORY } from "@/lib/movements/validation";
import type { Database } from "@/lib/supabase/database.types";

/**
 * Las cuentas de Informes: consumo por categoría, plata que entró y salió, gastos hormiga y los
 * saldos al cierre de una quincena. Solo suman movimientos; nada se guarda aparte.
 */

type Enums = Database["public"]["Enums"];
export type PocketKind = Enums["pocket_kind"];

export type ReportMovement = {
  amount: number;
  kind: Enums["movement_kind"];
  origin: Enums["movement_origin"];
  occurredOn: string;
  /** El vencimiento de gasto fijo que paga, si paga uno. */
  fixedDueOn: string | null;
  /** El movimiento del que sale (el costo de un retiro, los intereses de un pago). */
  parentId: string | null;
  from: PocketKind;
  to: PocketKind | null;
  category: { id: string; name: string; icon: string | null; isAnt: boolean } | null;
};

/** El valor límite de un gasto hormiga cuando la persona no lo ha cambiado. */
export const DEFAULT_ANT_THRESHOLD = 20_000;
/** Veces que una compra pequeña se repite en una categoría para volverse hormiga. */
export const ANT_MIN_REPEATS = 3;

/** Donde está la plata de la persona: lo que entra o sale de aquí es plata que entra o sale. */
const OWN_POCKETS: ReadonlySet<PocketKind> = new Set(["account", "cash", "fixed_expense", "goal"]);
const isWallet = (kind: PocketKind | null) => kind === "account" || kind === "cash";

/**
 * Lo que cuenta como consumo: los gastos registrados desde la cuenta o el efectivo (los mismos
 * de Inicio) y las compras con tarjeta en su fecha de compra. Traslados, pagos de tarjeta,
 * cuadres e intereses quedan fuera.
 */
export function isConsumption(movement: ReportMovement) {
  if (movement.kind !== "expense" || movement.origin !== "manual") return false;
  if (isWallet(movement.from)) return true;
  return movement.from === "credit_card" && movement.fixedDueOn === null;
}

export const isCardPurchase = (movement: ReportMovement) =>
  isConsumption(movement) && movement.from === "credit_card";

export type CategoryKey = string | null;
const keyOf = (movement: ReportMovement): CategoryKey => movement.category?.id ?? null;

/** Lo consumido en el período, y cuánto de eso fue con tarjeta, por categoría. */
export function consumptionByCategory(movements: readonly ReportMovement[]) {
  const rows = new Map<
    CategoryKey,
    { id: CategoryKey; name: string; icon: string | null; amount: number; card: number }
  >();
  for (const movement of movements) {
    if (!isConsumption(movement)) continue;
    const key = keyOf(movement);
    const row = rows.get(key) ?? {
      id: key,
      name: movement.category?.name ?? "Sin categoría",
      icon: movement.category?.icon ?? null,
      amount: 0,
      card: 0,
    };
    row.amount += movement.amount;
    if (movement.from === "credit_card") row.card += movement.amount;
    rows.set(key, row);
  }
  return [...rows.values()].sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
}

export const consumptionTotal = (movements: readonly ReportMovement[]) =>
  movements.filter(isConsumption).reduce((total, movement) => total + movement.amount, 0);

/**
 * Plata que entró y salió de la cuenta, el efectivo y los bolsillos. Un avance es plata
 * prestada, no ingreso. Pagar la tarjeta o una deuda sí es plata que sale; comprar con tarjeta
 * no (sale cuando se paga). Los cuadres van aparte, como «Sin registrar».
 */
export function moneyFlows(movements: readonly ReportMovement[]) {
  const flows = { income: 0, outflow: 0, borrowed: 0, fees: 0, unrecordedIn: 0, unrecordedOut: 0 };
  for (const m of movements) {
    if (m.origin === "reconciliation") {
      if (isWallet(m.from) && m.kind === "income") flows.unrecordedIn += m.amount;
      if (isWallet(m.from) && m.kind === "expense") flows.unrecordedOut += m.amount;
      continue;
    }
    if (m.kind === "income" && isWallet(m.from) && (m.origin === "manual" || m.origin === "payday"))
      flows.income += m.amount;
    if (m.kind === "expense" && m.origin === "manual" && OWN_POCKETS.has(m.from))
      flows.outflow += m.amount;
    if (
      m.kind === "transfer" &&
      OWN_POCKETS.has(m.from) &&
      (m.to === "credit_card" || m.to === "debt")
    )
      flows.outflow += m.amount;
    if (m.kind === "transfer" && m.from === "credit_card" && m.to !== null && OWN_POCKETS.has(m.to))
      flows.borrowed += m.amount;
    if (m.kind === "expense" && (m.origin === "statement" || m.category?.name === FEES_CATEGORY))
      flows.fees += m.amount;
  }
  return flows;
}

export type AntSummary = {
  total: number;
  count: number;
  /** De la que más pesa a la que menos. */
  categories: { id: CategoryKey; name: string; count: number; amount: number }[];
};

/**
 * Gastos hormiga: compras de hasta `threshold` que se repiten `ANT_MIN_REPEATS` veces o más en
 * la misma categoría, o cualquiera de ese valor en una categoría marcada como hormiga. Quedan
 * fuera los cobros que pone la app (costos de retiro, intereses), los gastos fijos y los cuadres.
 */
export function antSummary(movements: readonly ReportMovement[], threshold: number): AntSummary {
  const groups = new Map<
    CategoryKey,
    { id: CategoryKey; name: string; isAnt: boolean; count: number; amount: number }
  >();
  for (const movement of movements) {
    if (!isConsumption(movement) || movement.parentId !== null || movement.fixedDueOn !== null)
      continue;
    if (movement.amount > threshold || movement.category?.name === FEES_CATEGORY) continue;
    const key = keyOf(movement);
    const group = groups.get(key) ?? {
      id: key,
      name: movement.category?.name ?? "Sin categoría",
      isAnt: movement.category?.isAnt ?? false,
      count: 0,
      amount: 0,
    };
    group.count += 1;
    group.amount += movement.amount;
    groups.set(key, group);
  }
  const categories = [...groups.values()]
    .filter((group) => group.isAnt || group.count >= ANT_MIN_REPEATS)
    .map(({ id, name, count, amount }) => ({ id, name, count, amount }))
    .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
  return {
    total: categories.reduce((total, row) => total + row.amount, 0),
    count: categories.reduce((total, row) => total + row.count, 0),
    categories,
  };
}

export type PocketBalance = { pocketId: string; kind: PocketKind; name: string; balance: number };

/**
 * Cómo terminó una quincena: lo que quedó en la cuenta, el efectivo, cada bolsillo de gasto fijo
 * y cada meta (con lo que se le aportó en la quincena). La suma es el saldo total, el mismo que
 * mostraba Inicio ese día. La tarjeta y las deudas no van: son lo que se debe.
 */
export function closingBreakdown(
  atStart: readonly PocketBalance[],
  atEnd: readonly PocketBalance[],
) {
  const before = new Map(atStart.map((row) => [row.pocketId, row.balance]));
  const sum = (kind: PocketKind) =>
    atEnd.filter((row) => row.kind === kind).reduce((total, row) => total + row.balance, 0);
  const pockets = atEnd
    .filter((row) => row.kind === "fixed_expense" && row.balance !== 0)
    .map((row) => ({ name: row.name, balance: row.balance }));
  const goals = atEnd
    .filter((row) => row.kind === "goal")
    .map((row) => ({
      name: row.name,
      balance: row.balance,
      contributed: row.balance - (before.get(row.pocketId) ?? 0),
    }))
    .filter((goal) => goal.balance !== 0 || goal.contributed !== 0);
  const account = sum("account");
  const cash = sum("cash");
  return {
    account,
    cash,
    pockets,
    goals,
    total:
      account +
      cash +
      pockets.reduce((total, row) => total + row.balance, 0) +
      goals.reduce((total, row) => total + row.balance, 0),
  };
}

export type ClosingBreakdown = ReturnType<typeof closingBreakdown>;

/** Primer y último día de un mes, en ISO. */
export function monthBounds(month: YearMonth) {
  return { from: `${formatYearMonth(month)}-01`, to: lastDayOfMonthIso(month) };
}

export const previousMonth = (month: YearMonth) => addMonths(month, -1);

/** «diciembre», o «diciembre de 2025» si no es del año de `today`. */
export function monthName(month: YearMonth, currentYear: number) {
  const name = new Intl.DateTimeFormat("es-CO", { month: "long", timeZone: "UTC" }).format(
    new Date(Date.UTC(month.year, month.month - 1, 1)),
  );
  return month.year === currentYear ? name : `${name} de ${month.year}`;
}

/** «15 dic», con el año si no es el de `currentYear`. */
export function shortDay(iso: string, currentYear: number) {
  const [year, month, day] = iso.split("-").map(Number);
  const text = new Intl.DateTimeFormat("es-CO", {
    day: "numeric",
    month: "short",
    year: year === currentYear ? undefined : "numeric",
    timeZone: "UTC",
  })
    .format(new Date(Date.UTC(year, month - 1, day)))
    .replaceAll(".", "")
    .replace(/ de /g, " ");
  return text;
}

/** «Del 15 al 29 dic» o «Del 29 nov al 14 dic». */
export function rangeLabel(from: string, to: string, currentYear: number) {
  const end = shortDay(to, currentYear);
  const sameMonth = from.slice(0, 7) === to.slice(0, 7);
  const start = sameMonth ? String(Number(from.slice(8))) : shortDay(from, currentYear);
  return from === to ? `El ${end}` : `Del ${start} al ${end}`;
}
