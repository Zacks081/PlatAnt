/**
 * Las cuentas que el asistente puede pedirle a la app durante el chat. La IA nunca calcula: pide
 * una de estas, la app hace la cuenta y le devuelve las cifras ya escritas.
 */

import type { ClosingBreakdown } from "@/lib/reports/reports";

type Money = (amount: number) => string;

export type PeriodNumbers = {
  available: number;
  daily: number | null;
  remainingDays: number;
  categories: readonly { name: string; planned: number | null; spent: number }[];
};

const normalize = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();

/**
 * Qué pasaría con la quincena y con una categoría si hoy se hiciera una compra de la cuenta o en
 * efectivo. No registra nada ni cambia el presupuesto.
 */
export function simulatePurchase(
  period: PeriodNumbers,
  amount: number,
  categoryName: string | null,
  money: Money,
) {
  const after = period.available - amount;
  const category = categoryName
    ? period.categories.find((row) => normalize(row.name) === normalize(categoryName))
    : undefined;
  const left = category && category.planned !== null ? category.planned - category.spent : null;

  return {
    compra: money(amount),
    quincena: {
      libreAntes: money(Math.max(0, period.available)),
      libreDespues: money(Math.max(0, after)),
      faltariaParaCubrirLaQuincena: after < 0 ? money(-after) : null,
      libreParaGastarPorDiaAntes: period.daily === null ? null : money(period.daily),
      libreParaGastarPorDiaDespues:
        period.daily === null
          ? null
          : money(Math.floor(Math.max(0, after) / Math.max(1, period.remainingDays))),
      diasHastaElPago: period.remainingDays,
    },
    categoria: categoryName
      ? category
        ? {
            nombre: category.name,
            presupuesto: category.planned === null ? null : money(category.planned),
            gastado: money(category.spent),
            quedaDelPresupuestoAntes: left === null ? null : money(Math.max(0, left)),
            quedaDelPresupuestoDespues: left === null ? null : money(Math.max(0, left - amount)),
            seSaldriaDelPresupuestoPor:
              left !== null && amount > left ? money(amount - Math.max(0, left)) : null,
          }
        : { nombre: categoryName, noExiste: true }
      : null,
  };
}

export type ClosingNumbers = PeriodNumbers & {
  startsOn: string;
  asOf: string;
  received: number;
  planned: number;
  spent: number;
  fixedPaid: number;
  reconciled: number;
};

/** El cierre de una quincena pasada, con las mismas cifras de su pantalla de cierre. */
export function closingSummary(period: ClosingNumbers, money: Money) {
  return {
    desde: period.startsOn,
    hasta: period.asOf,
    recibido: money(period.received),
    teQuedoLibre: period.available >= 0 ? money(period.available) : null,
    teFalto: period.available < 0 ? money(-period.available) : null,
    presupuestoDeGastosVariables: money(period.planned),
    gastadoEnVariables: money(period.spent),
    pagadoEnGastosFijos: money(period.fixedPaid),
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
        margenQueQuedoDelPresupuesto:
          row.planned === null ? null : money(Math.max(0, row.planned - row.spent)),
        seSalioDelPresupuestoPor:
          row.planned !== null && row.spent > row.planned ? money(row.spent - row.planned) : null,
      })),
  };
}

/**
 * Cómo terminó una quincena: cuenta, efectivo, cada bolsillo y cada meta, con lo aportado en la
 * quincena. Las mismas cifras de «Cómo terminaste» en Informes.
 */
export function closingBalancesSummary(closing: ClosingBreakdown, money: Money) {
  return {
    enLaCuenta: money(closing.account),
    enEfectivo: money(closing.cash),
    bolsillosDeGastosFijos: closing.pockets.map((pocket) => ({
      nombre: pocket.name,
      saldo: money(pocket.balance),
    })),
    metas: closing.goals.map((goal) => ({
      nombre: goal.name,
      saldoAlCierre: money(goal.balance),
      aportadoEnLaQuincena: goal.contributed > 0 ? money(goal.contributed) : null,
      sacadoEnLaQuincena: goal.contributed < 0 ? money(-goal.contributed) : null,
    })),
    saldoFinal: money(closing.total),
  };
}

/** Las cifras en pesos que aparecen en un resultado, para permitir que la IA las mencione. */
export function amountsIn(value: unknown): string[] {
  return JSON.stringify(value).match(/\$\d[\d.]*\d|\$\d/g) ?? [];
}

/**
 * Montos que el usuario escribió en su pregunta («220.000», «$220000», «220 mil», «1,5 millones»),
 * para que la IA pueda repetirlos.
 */
export function questionAmounts(text: string, money: Money): string[] {
  const found: string[] = [];
  const pattern = /(\d+(?:[.,]\d+)*)\s*(millon(?:es)?|millón|palos?|mil(?:es)?|k)?/gi;
  for (const [, digits, unit] of text.matchAll(pattern)) {
    const word = unit?.toLowerCase();
    const scale = !word ? 1 : /^(mil|miles|k)$/.test(word) ? 1000 : 1_000_000;
    const value =
      scale === 1 ? Number(digits.replace(/[.,]/g, "")) : Number(digits.replace(",", ".")) * scale;
    if (Number.isFinite(value) && value >= 1000) found.push(money(Math.round(value)));
  }
  return found;
}
