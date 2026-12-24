import { describe, expect, it } from "vitest";

import { parseIsoDate, type CalendarDate } from "@/lib/dates";

import {
  alertsToNotify,
  computeAlerts,
  DEFAULT_ALERT_SETTINGS,
  nextFixedDue,
  notificationText,
  type AlertsInput,
  type PaymentInput,
} from "./alerts";

const d = (text: string) => parseIsoDate(text) as CalendarDate;
const pay = (key: string, dueOn: string, overrides: Partial<PaymentInput> = {}): PaymentInput => ({
  key,
  name: key,
  label: key,
  dueOn: d(dueOn),
  coverage: "full",
  href: `/${key}`,
  ...overrides,
});
// Martes 22 de diciembre de 2026.
const input = (overrides: Partial<AlertsInput> = {}): AlertsInput => ({
  today: d("2026-12-22"),
  settings: DEFAULT_ALERT_SETTINGS,
  payments: [],
  paydayLate: null,
  paydayHref: "/me-pagaron",
  budgets: [],
  periodId: "q1",
  budgetsHref: "/quincena",
  cashReconciled: false,
  cashHref: "/cuadrar/efectivo",
  ...overrides,
});
const keys = (overrides: Partial<AlertsInput>) =>
  computeAlerts(input(overrides)).map((alert) => alert.notifyKey);

describe("alertas de pagos", () => {
  it("avisa desde los días antes elegidos y el mismo día, ordenadas por fecha", () => {
    const payments = [
      pay("arriendo", "2026-12-25"),
      pay("internet", "2026-12-22"),
      pay("lejos", "2026-12-26"),
    ];
    expect(keys({ payments })).toEqual(["day:internet:2026-12-22", "before:arriendo:2026-12-25"]);
  });

  it("con 7 días de anticipación también avisa del que está lejos", () => {
    const settings = { ...DEFAULT_ALERT_SETTINGS, daysBefore: 7 };
    expect(keys({ settings, payments: [pay("lejos", "2026-12-29")] })).toEqual([
      "before:lejos:2026-12-29",
    ]);
    expect(keys({ settings, payments: [pay("lejos", "2026-12-30")] })).toEqual([]);
  });

  it("sin el aviso del mismo día, el pago de hoy se ve pero no se notifica", () => {
    const settings = { ...DEFAULT_ALERT_SETTINGS, sameDay: false };
    const [alert] = computeAlerts(input({ settings, payments: [pay("internet", "2026-12-22")] }));
    expect(alert.kind).toBe("payment-today");
    expect(alert.notifyKey).toBeNull();
  });

  it("un pago vencido sale primero, en coral, como atrasado", () => {
    const alerts = computeAlerts(
      input({ payments: [pay("internet", "2026-12-23"), pay("laura", "2026-12-20")] }),
    );
    expect(alerts[0]).toMatchObject({
      kind: "late",
      tone: "bad",
      notifyKey: "late:laura:2026-12-20",
    });
    expect(alerts[0].text.before).toBe("Estás atrasado en el pago de ");
  });

  it("distingue cobertura completa, parcial y pendiente", () => {
    const alerts = computeAlerts(
      input({
        payments: [
          pay("a", "2026-12-23", { coverage: "full" }),
          pay("b", "2026-12-24", { coverage: "partial" }),
          pay("c", "2026-12-25", { coverage: "none" }),
        ],
      }),
    );
    expect(alerts.map((alert) => alert.text.after)).toEqual([
      " vence mañana. Ya tienes la plata separada.",
      " vence el jue 24 dic. Tienes solo una parte separada.",
      " vence el vie 25 dic. Todavía no tienes nada separado.",
    ]);
    expect(alerts.map((alert) => alert.tone)).toEqual(["warn", "warn", "info"]);
  });

  it("un pago el 31 cae el último día de un mes más corto", () => {
    expect(nextFixedDue(d("2027-02-10"), 31)).toEqual(d("2027-02-28"));
    expect(keys({ today: d("2027-02-25"), payments: [pay("arriendo", "2027-02-28")] })).toEqual([
      "before:arriendo:2027-02-28",
    ]);
  });
});

describe("otras alertas", () => {
  it("«¿ya te pagaron?» solo si la fecha pasó y el aviso está prendido", () => {
    expect(keys({ paydayLate: d("2026-12-21") })).toEqual(["payday:2026-12-21"]);
    const settings = { ...DEFAULT_ALERT_SETTINGS, payday: false };
    expect(keys({ settings, paydayLate: d("2026-12-21") })).toEqual([]);
  });

  it("avisa de los topes desde el 80 % y cuando se pasa", () => {
    const budgets = [
      { key: "salidas", name: "Salidas", planned: 100_000, spent: 120_000 },
      { key: "mercado", name: "Mercado", planned: 100_000, spent: 85_000 },
      { key: "taxi", name: "Taxi", planned: 100_000, spent: 79_999 },
      { key: "sin-tope", name: "Ropa", planned: 0, spent: 50_000 },
    ];
    const alerts = computeAlerts(input({ budgets }));
    expect(alerts.map((alert) => alert.kind)).toEqual(["over", "near"]);
    expect(alerts.map((alert) => alert.notifyKey)).toEqual(["over:q1:salidas", "near:q1:mercado"]);
    expect(alerts[1].text.before).toBe("Vas en el 85 % del presupuesto de ");
  });

  it("el cuadre de efectivo solo los domingos, si está prendido y no se ha cuadrado", () => {
    const settings = { ...DEFAULT_ALERT_SETTINGS, cashReminder: true };
    const sunday = d("2026-12-27");
    expect(keys({ settings, today: sunday })).toEqual(["cash:2026-12-27"]);
    expect(keys({ settings, today: sunday, cashReconciled: true })).toEqual([]);
    expect(keys({ settings })).toEqual([]);
    expect(keys({ today: sunday })).toEqual([]);
  });
});

describe("notificación al celular", () => {
  it("no muestra valores ni nombres", () => {
    const alerts = computeAlerts(
      input({
        payments: [pay("Préstamo de Laura", "2026-12-20"), pay("Arriendo", "2026-12-24")],
        budgets: [{ key: "s", name: "Salidas", planned: 100_000, spent: 120_000 }],
      }),
    );
    const texts = [notificationText(alerts), ...alerts.map((alert) => notificationText([alert]))];
    for (const text of texts) {
      expect(text).not.toMatch(/\d{3}|\$|Laura|Arriendo|Salidas/);
    }
    expect(notificationText(alerts)).toBe("Tienes 3 avisos nuevos. Ábrela para ver el detalle.");
    expect(notificationText([alerts[0]])).toBe("Tienes un pago atrasado.");
  });
});

describe("lo que se manda al celular", () => {
  it("una alerta ya enviada no se repite, y las que no se notifican no se mandan", () => {
    const alerts = computeAlerts(
      input({
        settings: { ...DEFAULT_ALERT_SETTINGS, sameDay: false },
        payments: [
          pay("arriendo", "2026-12-22"),
          pay("luz", "2026-12-24"),
          pay("agua", "2026-12-25"),
        ],
      }),
    );
    expect(alerts).toHaveLength(3);
    const sent = new Set(["before:luz:2026-12-24"]);
    expect(alertsToNotify(alerts, sent).map((alert) => alert.notifyKey)).toEqual([
      "before:agua:2026-12-25",
    ]);
  });
});
