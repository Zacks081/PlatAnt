import type { Alert } from "@/lib/alerts/alerts";
import type { CalendarDate } from "@/lib/dates";
import { formatMoney } from "@/lib/money";

/**
 * Lo que el asistente sabe de las finanzas del usuario: solo totales ya calculados por la app,
 * con la plata escrita tal como la muestra la app. Nada de correo, nombre completo ni
 * descripciones de movimientos.
 */

export type SummaryInput = {
  today: CalendarDate;
  currency: string;
  /** Solo el primer nombre, para saludar. */
  name: string;
  balances: { account: number; cash: number };
  nextPay: { date: CalendarDate; days: number };
  /** Las cifras de la quincena (las mismas de Inicio), o null si no hay quincena abierta. */
  period: {
    day: number;
    periodDays: number;
    received: number;
    available: number;
    daily: number | null;
    spent: number;
    protected: number;
    missing: number;
    card: number;
    debts: number;
    goals: number;
    reconciled: number;
    status: "good" | "regular" | "bad";
    categories: readonly { name: string; planned: number | null; spent: number }[];
  } | null;
  goals: readonly { name: string; target: number; saved: number; reserve: number }[];
  alerts: readonly Alert[];
  /** Los gastos hormiga de la quincena en curso (los mismos de Informes). */
  ants?: { total: number; count: number; categories: readonly AntRow[] } | null;
};

type AntRow = { name: string; count: number; amount: number };

/** Los gastos hormiga, para el resumen o una herramienta del chat. */
export function antFacts(
  ants: { total: number; count: number; categories: readonly AntRow[] },
  money: (amount: number) => string,
) {
  return {
    total: money(ants.total),
    compras: ants.count,
    porCategoria: ants.categories.map((row) => ({
      categoria: row.name,
      veces: row.count,
      total: money(row.amount),
    })),
  };
}

const STATUS = { good: "va bien", regular: "va justa", bad: "se pasó" } as const;

const MONTHS = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
];
export const longDate = ({ year, month, day }: CalendarDate) => {
  const name = new Intl.DateTimeFormat("es-CO", { weekday: "long", timeZone: "UTC" }).format(
    new Date(Date.UTC(year, month - 1, day)),
  );
  return `${name} ${day} de ${MONTHS[month - 1]}`;
};

/** El resumen para la IA y las cifras que puede mencionar. */
export function buildSummary(input: SummaryInput) {
  const amounts = new Set<string>();
  const money = (amount: number) => {
    const text = formatMoney(amount, { currency: input.currency });
    amounts.add(text.replace("-", ""));
    return text;
  };
  const { period } = input;

  const facts = {
    hoy: longDate(input.today),
    nombre: input.name.trim().split(/\s+/)[0] ?? "",
    plata: {
      total: money(input.balances.account + input.balances.cash),
      enLaCuenta: money(input.balances.account),
      enEfectivo: money(input.balances.cash),
    },
    proximoPago: {
      fecha: longDate(input.nextPay.date),
      dias: input.nextPay.days,
      yaPasoSinRegistrarlo: input.nextPay.days < 0,
    },
    quincena: period && {
      dia: period.day,
      de: period.periodDays,
      comoVa: STATUS[period.status],
      recibido: money(period.received),
      gastado: money(period.spent),
      // Nada de cifras negativas: un «-» se pasa por alto y parece plata a favor.
      libreDeLaQuincena: money(Math.max(0, period.available)),
      faltaParaCubrirLaQuincena: period.available < 0 ? money(-period.available) : null,
      libreParaGastarHoy: period.daily === null ? null : money(period.daily),
      separado: {
        enBolsillosDeGastosFijos: money(period.protected),
        faltaPorSepararParaGastosFijos: money(period.missing),
        paraLaTarjeta: money(period.card),
        paraDeudas: money(period.debts),
        paraMetas: money(period.goals),
      },
      diferenciasDeSaldoSinRegistrar: {
        entroSinRegistrar: period.reconciled > 0 ? money(period.reconciled) : null,
        salioSinRegistrar: period.reconciled < 0 ? money(-period.reconciled) : null,
      },
      categorias: period.categories
        .filter((row) => row.spent > 0 || row.planned !== null)
        .map((row) => ({
          nombre: row.name,
          gastado: money(row.spent),
          presupuesto: row.planned === null ? null : money(row.planned),
          quedaDelPresupuesto:
            row.planned === null ? null : money(Math.max(0, row.planned - row.spent)),
          seSalioDelPresupuestoPor:
            row.planned !== null && row.spent > row.planned ? money(row.spent - row.planned) : null,
        })),
    },
    metas: input.goals.map((goal) => ({
      nombre: goal.name,
      objetivo: money(goal.target),
      yaAhorrado: money(goal.saved),
      aporteQueFaltaEstaQuincena: money(goal.reserve),
    })),
    gastosHormigaDeLaQuincena:
      input.ants && input.ants.total > 0 ? antFacts(input.ants, money) : null,
    avisos: input.alerts.map(
      (alert) => `${alert.text.before}${alert.text.name}${alert.text.after}`,
    ),
  };
  return { facts, amounts };
}

/** Las cifras en pesos del texto que no salen del resumen: la IA no debe inventar ninguna. */
export function unknownAmounts(text: string, amounts: ReadonlySet<string>) {
  return (text.match(/\$\s?\d[\d.]*\d|\$\s?\d/g) ?? [])
    .map((found) => found.replace(/\s/g, ""))
    .filter((found) => !amounts.has(found));
}

export type InsightRow = {
  on_date: string;
  status: "pending" | "ready" | "failed";
  updated_at: string;
};

/** Un consejo en preparación que no terminó en este tiempo se da por caído. */
const STALE_PENDING_MS = 2 * 60_000;
/** Si Gemini falló, se vuelve a intentar pasado este tiempo, no en cada visita. */
const RETRY_FAILED_MS = 30 * 60_000;

/**
 * Qué hacer con el consejo de hoy: mostrarlo, esperar a que otra visita lo termine, volver a
 * pedirlo (tomando la fila para que nadie más lo pida a la vez) o no mostrar nada.
 */
export function insightAction(row: InsightRow | null, now: Date) {
  if (!row) return "create" as const;
  if (row.status === "ready") return "show" as const;
  const age = now.getTime() - new Date(row.updated_at).getTime();
  if (row.status === "pending") return age > STALE_PENDING_MS ? "retry" : "wait";
  return age > RETRY_FAILED_MS ? "retry" : "skip";
}
