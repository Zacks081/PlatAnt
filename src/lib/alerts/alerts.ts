import { nextOnDay } from "@/lib/credit-card/schedule";
import { compareDates, daysBetween, formatIsoDate, weekday, type CalendarDate } from "@/lib/dates";
import { onDayLabel } from "@/lib/movements/format";

/**
 * Alertas: lo que el usuario debe saber hoy. No se guardan: se calculan cada vez con cómo está
 * todo, así que una alerta se va sola cuando se resuelve (se paga, se registra el pago, se
 * cuadra). Las notificaciones al celular sí se anotan, para mandarlas una sola vez.
 */

export type AlertSettings = {
  /** Cuántos días antes de un pago se avisa. */
  daysBefore: number;
  /** Avisar también el día del pago. */
  sameDay: boolean;
  payday: boolean;
  budgets: boolean;
  cashReminder: boolean;
};

export const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  daysBefore: 3,
  sameDay: true,
  payday: true,
  budgets: true,
  cashReminder: false,
};

export const DAYS_BEFORE_OPTIONS = [1, 3, 5, 7] as const;

/** Cuánto de un pago está apartado. */
export type Coverage = "full" | "partial" | "none";

export type PaymentInput = {
  /** Identifica el compromiso: «fixed:<id>», «debt:<id>» o «card». */
  key: string;
  name: string;
  /** Cómo se nombra dentro de una frase: «la tarjeta», «Internet». */
  label: string;
  dueOn: CalendarDate;
  coverage: Coverage;
  href: string;
};

export type AlertsInput = {
  today: CalendarDate;
  settings: AlertSettings;
  payments: readonly PaymentInput[];
  /** La fecha estimada del pago, si ya pasó y no se ha registrado. */
  paydayLate: CalendarDate | null;
  paydayHref: string;
  /** Los topes de la quincena actual, con su id para no repetir avisos. */
  budgets: readonly { key: string; name: string; planned: number; spent: number }[];
  periodId: string | null;
  budgetsHref: string;
  /** Si ya se cuadró el efectivo hoy. */
  cashReconciled: boolean;
  cashHref: string;
};

export type AlertTone = "bad" | "warn" | "info" | "action";
export type AlertKind = "late" | "payment" | "payment-today" | "payday" | "over" | "near" | "cash";

export type Alert = {
  kind: AlertKind;
  tone: AlertTone;
  /** La frase, con el nombre del compromiso aparte para resaltarlo. */
  text: { before: string; name: string; after: string };
  when: string;
  href: string;
  /** Clave de la notificación al celular, o null si esta alerta no se notifica hoy. */
  notifyKey: string | null;
};

/** El próximo día de pago de un gasto fijo, desde hoy (el 31 cae el último día de meses cortos). */
export function nextFixedDue(today: CalendarDate, dueDay: number): CalendarDate {
  return nextOnDay(today, dueDay, true);
}

const NEAR_BUDGET = 0.8;
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Las alertas de hoy, en el orden en que se muestran. */
export function computeAlerts(input: AlertsInput): Alert[] {
  const { today, settings } = input;
  const iso = formatIsoDate(today);
  const late: Alert[] = [];
  const upcoming: { alert: Alert; dueOn: CalendarDate }[] = [];

  for (const payment of input.payments) {
    const days = daysBetween(today, payment.dueOn);
    const due = formatIsoDate(payment.dueOn);
    if (days < 0) {
      late.push({
        kind: "late",
        tone: "bad",
        text: { before: "Estás atrasado en el pago de ", name: payment.label, after: "." },
        when: `Venció ${onDayLabel(due, today)}`,
        href: payment.href,
        notifyKey: `late:${payment.key}:${due}`,
      });
      continue;
    }
    if (days > settings.daysBefore) continue;
    const covered = {
      full: ". Ya tienes la plata separada.",
      partial: ". Tienes solo una parte separada.",
      none: ". Todavía no tienes nada separado.",
    }[payment.coverage];
    upcoming.push({
      dueOn: payment.dueOn,
      alert: {
        kind: days === 0 ? "payment-today" : "payment",
        tone: payment.coverage === "none" ? "info" : "warn",
        text: {
          before: "",
          name: capitalize(payment.label),
          after: ` vence ${days === 1 ? "mañana" : onDayLabel(due, today)}${covered}`,
        },
        when: days === 0 ? "Hoy" : days === 1 ? "Mañana" : `En ${days} días`,
        href: payment.href,
        notifyKey:
          days > 0
            ? `before:${payment.key}:${due}`
            : settings.sameDay
              ? `day:${payment.key}:${due}`
              : null,
      },
    });
  }

  const payday: Alert[] =
    settings.payday && input.paydayLate
      ? [
          {
            kind: "payday",
            tone: "action",
            text: {
              before: "¿Ya te pagaron? Lo esperábamos ",
              name: "",
              after: `${onDayLabel(formatIsoDate(input.paydayLate), today)}.`,
            },
            when: "Toca para registrarlo",
            href: input.paydayHref,
            notifyKey: `payday:${formatIsoDate(input.paydayLate)}`,
          },
        ]
      : [];

  const budgets: Alert[] = settings.budgets
    ? input.budgets
        .filter((row) => row.planned > 0 && row.spent >= row.planned * NEAR_BUDGET)
        .map((row): Alert => {
          const over = row.spent > row.planned;
          const percent = Math.floor((row.spent / row.planned) * 100);
          return {
            kind: over ? "over" : "near",
            tone: over ? "bad" : "warn",
            text: over
              ? {
                  before: "Te pasaste del presupuesto de ",
                  name: row.name,
                  after: " esta quincena.",
                }
              : {
                  before: `Vas en el ${percent} % del presupuesto de `,
                  name: row.name,
                  after: ".",
                },
            when: "Esta quincena",
            href: input.budgetsHref,
            notifyKey: `${over ? "over" : "near"}:${input.periodId}:${row.key}`,
          };
        })
        .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "over" ? -1 : 1))
    : [];

  // El recordatorio de cuadre es los domingos (weekday 6) mientras no se haya cuadrado.
  const cash: Alert[] =
    settings.cashReminder && weekday(today) === 6 && !input.cashReconciled
      ? [
          {
            kind: "cash",
            tone: "info",
            text: { before: "Es domingo: cuenta tu efectivo y cuádralo.", name: "", after: "" },
            when: "Hoy",
            href: input.cashHref,
            notifyKey: `cash:${iso}`,
          },
        ]
      : [];

  return [
    ...late,
    ...payday,
    ...upcoming.sort((a, b) => compareDates(a.dueOn, b.dueOn)).map((item) => item.alert),
    ...budgets,
    ...cash,
  ];
}

/**
 * El texto de la notificación al celular: discreto, sin valores ni nombres, porque se ve en la
 * pantalla bloqueada. Los detalles se ven al abrir la app.
 */
export function notificationText(alerts: readonly Alert[]): string {
  if (alerts.length !== 1)
    return `Tienes ${alerts.length} avisos nuevos. Ábrela para ver el detalle.`;
  return {
    late: "Tienes un pago atrasado.",
    payment: "Tienes un pago en los próximos días.",
    "payment-today": "Hoy tienes un pago.",
    payday: "¿Ya te pagaron? Regístralo en la app.",
    over: "Te pasaste de un presupuesto de la quincena.",
    near: "Vas cerca de un presupuesto de la quincena.",
    cash: "Es domingo: cuadra tu efectivo.",
  }[alerts[0].kind];
}

/** Las alertas que van al celular: las que tienen clave y no se han mandado antes. */
export function alertsToNotify(
  alerts: readonly Alert[],
  sentKeys: ReadonlySet<string>,
): (Alert & { notifyKey: string })[] {
  return alerts.filter(
    (alert): alert is Alert & { notifyKey: string } =>
      alert.notifyKey !== null && !sentKeys.has(alert.notifyKey),
  );
}
