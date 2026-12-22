import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { closingBalancesSummary } from "@/lib/assistant/tools";
import type { CurrentUser } from "@/lib/auth/session";
import { formatMoney } from "@/lib/money";
import type { Db } from "@/lib/movements/data";
import { getMonthReport, getPeriodReport } from "@/lib/reports/data";
import type { Database } from "@/lib/supabase/database.types";

import { admin, createTestUser, deleteTestUsers } from "./local-supabase";

vi.mock("server-only", () => ({}));

type TestUser = Awaited<ReturnType<typeof createTestUser>>;
type MovementInsert = Database["public"]["Tables"]["movements"]["Insert"];

function ok<T>(result: { data: T; error: { message: string } | null }) {
  if (result.error) throw new Error(result.error.message);
  return result.data as NonNullable<T>;
}

let ana: TestUser;
let beto: TestUser;
const ids = { account: "", cash: "", card: "", goal: "", cafe: "", comida: "" };
const periods: string[] = [];
const money = (amount: number) => formatMoney(amount);

const asUser = (user: TestUser): CurrentUser => ({
  id: user.id,
  name: "Ana",
  currency: "COP",
  timeZone: "America/Bogota",
  payFrequency: "biweekly",
  onboardingCompleted: true,
  onboardingStep: 6,
  monthlyIncome: null,
  payDays: [15, 30],
});
const db = (user: TestUser) => user.client as unknown as Db;

async function insert(rows: MovementInsert | MovementInsert[]) {
  ok(await ana.client.from("movements").insert(rows));
}

const spend = (amount: number, on: string, category: string, pocket = ids.account) =>
  ({
    kind: "expense",
    origin: "manual",
    amount,
    occurred_on: on,
    pocket_id: pocket,
    category_id: category,
  }) satisfies MovementInsert;

const transfer = (amount: number, on: string, from: string, to: string) =>
  ({
    kind: "transfer",
    origin: "manual",
    amount,
    occurred_on: on,
    pocket_id: from,
    to_pocket_id: to,
  }) satisfies MovementInsert;

async function pay(month: string, slot: 1 | 2, on: string, expectedEnd: string) {
  periods.push(
    ok(
      await ana.client.rpc("open_pay_period", {
        p_amount: 1_000_000,
        p_pay_slot: slot,
        p_pay_month: month,
        p_received_on: on,
        p_expected_end_on: expectedEnd,
      }),
    )!,
  );
}

beforeAll(async () => {
  ana = await createTestUser("Ana");
  beto = await createTestUser("Beto");
  ok(
    await ana.client.rpc("save_credit_card", {
      p_statement_day: 25,
      p_payment_day: 11,
      p_monthly_rate: 3,
      p_rate_is_estimated: true,
      p_debt: 0,
    }),
  );
  ids.goal = ok(
    await ana.client
      .from("goals")
      .insert({ name: "Viaje", target_amount: 1_200_000, target_date: "2027-06-30", split: "half" })
      .select("id")
      .single(),
  ).id;
  const pockets = ok(await ana.client.from("pockets").select("id, kind"));
  const pocket = (kind: string) => pockets.find((row) => row.kind === kind)!.id;
  ids.account = pocket("account");
  ids.cash = pocket("cash");
  ids.card = pocket("credit_card");
  const goalPocket = pocket("goal");
  const categories = ok(await ana.client.from("categories").select("id").eq("kind", "expense"));
  ids.cafe = categories[0].id;
  ids.comida = categories[1].id;
  ok(
    await ana.client.from("categories").update({ is_ant: false }).in("id", [ids.cafe, ids.comida]),
  );

  // Tres quincenas: 15 oct, 30 oct y 13 nov (la que sigue abierta).
  await pay("2026-10-01", 1, "2026-10-15", "2026-10-30");
  await pay("2026-10-01", 2, "2026-10-30", "2026-11-13");
  await pay("2026-11-01", 1, "2026-11-13", "2026-11-30");

  await insert([
    spend(5_000, "2026-10-16", ids.cafe, ids.cash),
    spend(5_000, "2026-10-17", ids.cafe, ids.cash),
    spend(5_000, "2026-10-18", ids.cafe, ids.cash),
    spend(40_000, "2026-10-20", ids.comida),
    spend(60_000, "2026-10-21", ids.comida, ids.card),
    transfer(100_000, "2026-10-22", ids.account, ids.cash),
    transfer(50_000, "2026-10-23", ids.account, ids.card),
    transfer(200_000, "2026-10-24", ids.card, ids.account),
    transfer(80_000, "2026-10-26", ids.account, goalPocket),
    // Segunda quincena: un gasto, y la meta devuelve algo.
    spend(30_000, "2026-11-02", ids.comida),
    transfer(20_000, "2026-11-03", goalPocket, ids.account),
  ]);
  // Un cuadre de efectivo: lo crea la app con su función; aquí va con fecha de octubre.
  ok(
    await admin.from("movements").insert({
      user_id: ana.id,
      kind: "expense",
      origin: "reconciliation",
      amount: 7_000,
      occurred_on: "2026-10-25",
      pocket_id: ids.cash,
    }),
  );
});

afterAll(deleteTestUsers);

describe("informe de una quincena cerrada", () => {
  it("coincide con Inicio y el cierre, y suma las compras con tarjeta en su categoría", async () => {
    const report = (await getPeriodReport(db(ana), asUser(ana), periods[0]))!;
    // El gastado de Inicio: lo de la cuenta y el efectivo, sin el cuadre.
    expect(report.spending.spent).toBe(55_000);
    expect(report.cardTotal).toBe(60_000);
    expect(report.total).toBe(115_000);
    const byId = new Map(report.categories.map((row) => [row.id, row]));
    expect(byId.get(ids.comida)).toMatchObject({ amount: 100_000, card: 60_000 });
    expect(byId.get(ids.cafe)).toMatchObject({ amount: 15_000, card: 0 });
    for (const row of report.spending.categories) {
      expect(byId.get(row.category_id)!.amount - byId.get(row.category_id)!.card).toBe(row.spent);
    }
    expect(report.categories.reduce((total, row) => total + row.amount, 0)).toBe(report.total);
  });

  it("separa el avance, el cuadre y los pagos, y encuentra los gastos hormiga", async () => {
    const report = (await getPeriodReport(db(ana), asUser(ana), periods[0]))!;
    expect(report.flows).toEqual({
      income: 1_000_000,
      outflow: 15_000 + 40_000 + 50_000,
      borrowed: 200_000,
      fees: 0,
      unrecordedIn: 0,
      unrecordedOut: 7_000,
    });
    expect(report.ants).toMatchObject({ total: 15_000, count: 3 });
    expect(report.ants.categories[0].id).toBe(ids.cafe);
  });

  it("da los saldos al cierre, y el sueldo siguiente queda en la quincena que abre", async () => {
    const report = (await getPeriodReport(db(ana), asUser(ana), periods[0]))!;
    expect(report.period.endsOn).toBe("2026-10-29");
    expect(report.closing).toEqual({
      account: 1_000_000 - 40_000 - 100_000 - 50_000 + 200_000 - 80_000,
      cash: 100_000 - 15_000 - 7_000,
      pockets: [],
      goals: [{ name: "Viaje", balance: 80_000, contributed: 80_000 }],
      total: 930_000 + 78_000 + 80_000,
    });
    const second = (await getPeriodReport(db(ana), asUser(ana), periods[1]))!;
    expect(second.closing).toMatchObject({
      account: 930_000 + 1_000_000 - 30_000 + 20_000,
      goals: [{ name: "Viaje", balance: 60_000, contributed: -20_000 }],
    });
    // El asistente recibe el mismo desglose.
    expect(closingBalancesSummary(report.closing!, money)).toMatchObject({
      enLaCuenta: money(930_000),
      enEfectivo: money(78_000),
      saldoFinal: money(1_088_000),
    });
  });

  it("una corrección con fecha vieja cambia el cierre, Inicio e Informes por igual", async () => {
    await insert(spend(10_000, "2026-10-27", ids.comida));
    const report = (await getPeriodReport(db(ana), asUser(ana), periods[0]))!;
    expect(report.spending.spent).toBe(65_000);
    expect(report.total).toBe(125_000);
    expect(report.closing?.account).toBe(920_000);
    const second = (await getPeriodReport(db(ana), asUser(ana), periods[1]))!;
    expect(second.closing?.account).toBe(920_000 + 1_000_000 - 30_000 + 20_000);
  });

  it("compara con la quincena anterior completa", async () => {
    const second = (await getPeriodReport(db(ana), asUser(ana), periods[1]))!;
    expect(second.total).toBe(30_000);
    expect(second.previousTotal).toBe(125_000);
    expect(second.olderId).toBe(periods[0]);
    expect(second.newerId).toBe(periods[2]);
  });
});

describe("quincena sin movimientos y vista de mes", () => {
  it("la quincena en curso sin gastos queda en cero, sin hormiga", async () => {
    const report = (await getPeriodReport(db(ana), asUser(ana)))!;
    expect(report.period.id).toBe(periods[2]);
    expect(report.closing).toBeNull();
    expect(report.total).toBe(0);
    expect(report.categories).toEqual([]);
    expect(report.ants.total).toBe(0);
  });

  it("el mes suma lo del mes, con las compras con tarjeta en su fecha", async () => {
    const october = await getMonthReport(db(ana), asUser(ana), { year: 2026, month: 10 });
    expect(october.total).toBe(15_000 + 40_000 + 60_000 + 10_000);
    expect(october.cardTotal).toBe(60_000);
    expect(october.previousTotal).toBeNull();
    expect(october.hasOlder).toBe(false);
    expect(october.flows.income).toBe(2_000_000);
    const november = await getMonthReport(db(ana), asUser(ana), { year: 2026, month: 11 });
    expect(november.total).toBe(30_000);
    expect(november.previousTotal).toBe(125_000);
    // Su estado es el de la última quincena que empezó y cerró en noviembre.
    expect(november.stateFrom).toBeNull();
    expect(october.stateFrom).toBe("2026-10-30");
  });
});

describe("valor límite de los gastos hormiga", () => {
  const threshold = async (user: TestUser) =>
    ok(await user.client.from("profiles").select("ant_threshold").eq("id", user.id).single())
      .ant_threshold;

  it("empieza en $20.000 y cada quien cambia solo el suyo", async () => {
    expect(await threshold(ana)).toBe(20_000);
    ok(await ana.client.from("profiles").update({ ant_threshold: 4_000 }).eq("id", ana.id));
    expect(await threshold(ana)).toBe(4_000);
    const report = (await getPeriodReport(db(ana), asUser(ana), periods[0]))!;
    expect(report.ants.total).toBe(0);
    await beto.client.from("profiles").update({ ant_threshold: 1 }).eq("id", ana.id);
    expect(await threshold(ana)).toBe(4_000);
    const zero = await ana.client.from("profiles").update({ ant_threshold: 0 }).eq("id", ana.id);
    expect(zero.error).not.toBeNull();
  });

  it("nadie ve los saldos de otro", async () => {
    const rows = ok(await beto.client.rpc("pocket_balances_at", { p_before: "2027-01-01" }));
    expect(rows.some((row) => Object.values(ids).includes(row.pocket_id))).toBe(false);
  });
});
