import "server-only";

import type { CurrentUser } from "@/lib/auth/session";
import { addDays, formatIsoDate, parseIsoDate, todayInTimeZone, type YearMonth } from "@/lib/dates";
import type { Db } from "@/lib/movements/data";
import { getPeriodSpending } from "@/lib/pay-periods/spending-data";

import {
  antSummary,
  closingBreakdown,
  consumptionByCategory,
  consumptionTotal,
  DEFAULT_ANT_THRESHOLD,
  isCardPurchase,
  monthBounds,
  moneyFlows,
  previousMonth,
  type PocketBalance,
  type ReportMovement,
} from "./reports";

const MOVEMENT_FIELDS =
  "amount, kind, origin, occurred_on, fixed_due_on, parent_id, categories(id, name, icon, is_ant), pockets!movements_user_id_pocket_id_fkey(kind), to_pocket:pockets!movements_user_id_to_pocket_id_fkey(kind)" as const;
/** La base entrega de a 1.000 filas como máximo (max_rows de Supabase). */
const PAGE = 1000;

/** Los movimientos entre dos fechas (incluidas), listos para las cuentas de Informes. */
export async function getReportMovements(db: Db, from: string, to: string) {
  const rows: ReportMovement[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await db
      .from("movements")
      .select(MOVEMENT_FIELDS)
      .gte("occurred_on", from)
      .lte("occurred_on", to)
      .order("occurred_on")
      .order("id")
      .range(offset, offset + PAGE - 1);
    if (error) throw new Error(`No se pudieron cargar los movimientos: ${error.message}`);
    for (const row of data) {
      rows.push({
        amount: row.amount,
        kind: row.kind,
        origin: row.origin,
        occurredOn: row.occurred_on,
        fixedDueOn: row.fixed_due_on,
        parentId: row.parent_id,
        from: row.pockets.kind,
        to: row.to_pocket?.kind ?? null,
        category: row.categories && {
          id: row.categories.id,
          name: row.categories.name,
          icon: row.categories.icon,
          isAnt: row.categories.is_ant,
        },
      });
    }
    if (data.length < PAGE) return rows;
  }
}

/** Hasta qué valor una compra puede ser hormiga, según el perfil. */
export async function getAntThreshold(db: Db, user: CurrentUser) {
  const { data } = await db
    .from("profiles")
    .select("ant_threshold")
    .eq("id", user.id)
    .maybeSingle();
  return data?.ant_threshold ?? DEFAULT_ANT_THRESHOLD;
}

/** El saldo de cada bolsillo con los movimientos anteriores a `before`. */
async function getBalancesBefore(db: Db, before: string): Promise<PocketBalance[]> {
  const { data, error } = await db.rpc("pocket_balances_at", { p_before: before });
  if (error) throw new Error(`No se pudieron cargar los saldos: ${error.message}`);
  return data.map((row) => ({
    pocketId: row.pocket_id,
    kind: row.kind,
    name: row.name,
    balance: Number(row.balance),
  }));
}

/**
 * Cómo terminó la quincena que empezó en `startsOn` y cerró cuando llegó el pago de
 * `nextStart`: el sueldo nuevo ya es de la quincena que abre. Lo usan Informes y el asistente.
 */
export async function getClosingBreakdown(db: Db, startsOn: string, nextStart: string) {
  const [atStart, atEnd] = await Promise.all([
    getBalancesBefore(db, startsOn),
    getBalancesBefore(db, nextStart),
  ]);
  return closingBreakdown(atStart, atEnd);
}

// shortcut: 240 quincenas son diez años de pagos; con más, las más viejas no se pueden navegar.
const MAX_PERIODS = 240;

async function getPeriods(db: Db) {
  const { data, error } = await db
    .from("pay_periods")
    .select("id, started_on")
    .order("pay_month", { ascending: false })
    .order("pay_slot", { ascending: false })
    .limit(MAX_PERIODS);
  if (error) throw new Error(`No se pudieron cargar las quincenas: ${error.message}`);
  return data;
}

const dayBefore = (iso: string) => formatIsoDate(addDays(parseIsoDate(iso)!, -1));
const minIso = (a: string, b: string) => (a < b ? a : b);

/**
 * El informe de una quincena (la que está en curso si no se pide otra). Las cifras por
 * categoría y el estado son los mismos de Inicio y del cierre; a eso se suman las compras con
 * tarjeta en su fecha de compra. `null` si no hay quincenas o no existe la pedida.
 */
export async function getPeriodReport(db: Db, user: CurrentUser, periodId?: string) {
  const today = todayInTimeZone(user.timeZone);
  const todayIso = formatIsoDate(today);
  const periods = await getPeriods(db);
  const index = periodId ? periods.findIndex((period) => period.id === periodId) : 0;
  const period = periods[index];
  if (!period) return null;
  const newer = periods[index - 1] ?? null;
  const older = periods[index + 1] ?? null;
  const endsOn = newer ? dayBefore(newer.started_on) : todayIso;

  const [spending, movements, threshold, closing] = await Promise.all([
    getPeriodSpending(db, user, period.id, todayIso),
    getReportMovements(db, older?.started_on ?? period.started_on, endsOn),
    getAntThreshold(db, user),
    newer ? getClosingBreakdown(db, period.started_on, newer.started_on) : null,
  ]);
  if (!spending) return null;
  const inPeriod = movements.filter((m) => m.occurredOn >= period.started_on);

  // Tope y gastado de cada categoría, como en Inicio, más lo comprado con tarjeta.
  const card = new Map(
    consumptionByCategory(inPeriod)
      .filter((row) => row.card > 0)
      .map((row) => [row.id, row]),
  );
  const categories = spending.categories.map((row) => {
    const cardAmount = card.get(row.category_id)?.card ?? 0;
    card.delete(row.category_id);
    return {
      id: row.category_id,
      name: row.name,
      planned: row.planned,
      remainder: row.remainder,
      amount: row.spent + cardAmount,
      card: cardAmount,
    };
  });
  for (const row of card.values()) {
    categories.push({ ...row, planned: null, remainder: null, amount: row.card });
  }
  categories.sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
  const cardTotal = categories.reduce((total, row) => total + row.card, 0);

  // Contra la quincena anterior: a la misma altura si esta sigue abierta, entera si ya cerró.
  const olderMovements = older ? movements.filter((m) => m.occurredOn < period.started_on) : [];
  const olderUntil = older
    ? newer
      ? null
      : formatIsoDate(addDays(parseIsoDate(older.started_on)!, spending.day - 1))
    : null;
  const previousTotal = older
    ? consumptionTotal(
        olderUntil ? olderMovements.filter((m) => m.occurredOn <= olderUntil) : olderMovements,
      )
    : null;

  return {
    period: { id: period.id, startsOn: period.started_on, endsOn },
    /** 0 es la quincena en curso, 1 la anterior, y así. */
    index,
    olderId: older?.id ?? null,
    newerId: newer?.id ?? null,
    spending,
    total: spending.spent + cardTotal,
    cardTotal,
    categories: categories.filter((row) => row.amount > 0 || row.planned !== null),
    flows: moneyFlows(inPeriod),
    ants: antSummary(inPeriod, threshold),
    threshold,
    previousTotal,
    closing,
  };
}

export type PeriodReport = NonNullable<Awaited<ReturnType<typeof getPeriodReport>>>;

/**
 * El informe de un mes. Las compras con tarjeta cuentan en su fecha de compra. El estado es el
 * de la quincena en curso si el mes es el actual, o el de la última quincena que empezó y
 * cerró en ese mes.
 */
export async function getMonthReport(db: Db, user: CurrentUser, month: YearMonth) {
  const today = todayInTimeZone(user.timeZone);
  const todayIso = formatIsoDate(today);
  const current = month.year === today.year && month.month === today.month;
  const bounds = monthBounds(month);
  const endsOn = minIso(bounds.to, todayIso);
  const previous = monthBounds(previousMonth(month));

  const [movements, threshold, periods, first] = await Promise.all([
    getReportMovements(db, previous.from, endsOn),
    getAntThreshold(db, user),
    getPeriods(db),
    db.from("movements").select("occurred_on").order("occurred_on").limit(1).maybeSingle(),
  ]);
  const inMonth = movements.filter((m) => m.occurredOn >= bounds.from);

  const stateIndex = current
    ? 0
    : periods.findIndex(
        (period, index) =>
          index > 0 && period.started_on >= bounds.from && period.started_on <= bounds.to,
      );
  const statePeriod = stateIndex >= 0 ? periods[stateIndex] : undefined;
  const spending = statePeriod ? await getPeriodSpending(db, user, statePeriod.id, todayIso) : null;

  // Contra el mes anterior: hasta el mismo día si este sigue en curso, entero si ya pasó.
  const sameDay = formatIsoDate({
    ...previousMonth(month),
    day: Math.min(today.day, Number(previous.to.slice(8))),
  });
  const olderMovements = movements.filter((m) => m.occurredOn < bounds.from);
  const previousTotal = consumptionTotal(
    current ? olderMovements.filter((m) => m.occurredOn <= sameDay) : olderMovements,
  );
  const firstOn = first.data?.occurred_on ?? todayIso;

  return {
    month,
    current,
    from: bounds.from,
    endsOn,
    spending,
    stateFrom: statePeriod?.started_on ?? null,
    total: consumptionTotal(inMonth),
    cardTotal: inMonth.filter(isCardPurchase).reduce((total, m) => total + m.amount, 0),
    categories: consumptionByCategory(inMonth),
    flows: moneyFlows(inMonth),
    ants: antSummary(inMonth, threshold),
    threshold,
    // Sin movimientos en el mes anterior no hay con qué comparar.
    previousTotal: firstOn <= previous.to ? previousTotal : null,
    hasOlder: firstOn < bounds.from,
    hasNewer: !current,
  };
}

export type MonthReport = Awaited<ReturnType<typeof getMonthReport>>;

/** Los gastos hormiga de la quincena en curso, para el aviso de Inicio y el asistente. */
export async function getCurrentAnts(db: Db, user: CurrentUser, startsOn: string) {
  const today = formatIsoDate(todayInTimeZone(user.timeZone));
  const [movements, threshold] = await Promise.all([
    getReportMovements(db, startsOn, today),
    getAntThreshold(db, user),
  ]);
  return antSummary(movements, threshold);
}
