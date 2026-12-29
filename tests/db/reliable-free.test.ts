import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { CurrentUser } from "@/lib/auth/session";
import { moveSavings, pendingSavings } from "@/lib/goals/carry";
import type { Db } from "@/lib/movements/data";
import { getPeriodSpending } from "@/lib/pay-periods/spending-data";
import { getPendingPayments } from "@/lib/pockets/fixed-data";

import { admin, createTestUser, deleteTestUsers } from "./local-supabase";

vi.mock("server-only", () => ({}));

/** «Libre» debe coincidir con cómo se paga y se ahorra de verdad. Pagos los 15 y 30. */

let ana: Awaited<ReturnType<typeof createTestUser>>;
let db: Db;
let user: CurrentUser;

function ok<T>(result: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (result.error) throw new Error(result.error.message);
  return result.data as NonNullable<T>;
}

const pay = async (month: string, slot: 1 | 2, on: string, next: string) =>
  ok(
    await db.rpc("open_pay_period", {
      p_amount: 1_200_000,
      p_received_on: on,
      p_pay_month: `${month}-01`,
      p_pay_slot: slot,
      p_expected_end_on: next,
    }),
  );
const spending = async (period: string, on: string) =>
  (await getPeriodSpending(db, user, period, on))!;
const pocket = async (kind: "account" | "cash") =>
  ok(await db.from("pockets").select("id").eq("kind", kind).single()).id;

beforeEach(async () => {
  ana = await createTestUser("Ana");
  db = ana.client as unknown as Db;
  user = { id: ana.id, payDays: [15, 30], timeZone: "America/Bogota" } as CurrentUser;
});
afterAll(deleteTestUsers);

describe("gasto fijo que se paga una parte cada quincena", () => {
  async function rent(perPeriod = true, amount = 600_000) {
    const row = ok(
      await db
        .from("fixed_expenses")
        .insert({
          name: "Arriendo",
          amount,
          due_day: 30,
          split: "half",
          per_period: perPeriod,
          created_at: "2026-08-01T12:00:00Z",
        })
        .select("id")
        .single(),
    );
    return row.id;
  }
  const payRent = (id: string, on: string, due: string, amount = 300_000) =>
    db.rpc("pay_fixed_expense", {
      p_fixed_expense: id,
      p_amount: amount,
      p_occurred_on: on,
      p_due_on: due,
    });

  it("cada quincena pide y paga solo su parte", async () => {
    const id = await rent();
    const first = await pay("2026-09", 1, "2026-09-15", "2026-09-30");
    expect((await spending(first, "2026-09-15")).available).toBe(900_000);
    expect(await getPendingPayments(db)).toEqual([
      { id, name: "Arriendo", dueOn: "2026-09-29", amount: 300_000 },
    ]);

    ok(await payRent(id, "2026-09-15", "2026-09-29"));
    expect((await spending(first, "2026-09-16")).available).toBe(900_000);
    expect(await getPendingPayments(db)).toEqual([]);
    expect((await payRent(id, "2026-09-15", "2026-09-29")).error?.code).toBe("PA409");

    const second = await pay("2026-09", 2, "2026-09-30", "2026-10-15");
    expect((await spending(second, "2026-09-30")).available).toBe(1_800_000);
    ok(await payRent(id, "2026-10-01", "2026-10-14"));
    expect((await spending(second, "2026-10-02")).available).toBe(1_800_000);
  });

  it("la parte atrasada se suma a la nueva, sin pedir el mes entero", async () => {
    const id = await rent(true, 600_001);
    await pay("2026-09", 1, "2026-09-15", "2026-09-30");
    const second = await pay("2026-09", 2, "2026-09-30", "2026-10-15");
    const view = await spending(second, "2026-10-01");
    expect([view.protected, view.missing, view.available]).toEqual([600_001, 0, 1_799_999]);
    expect((await getPendingPayments(db))[0]).toMatchObject({ id, dueOn: "2026-09-29" });
  });

  it("si pasa a pagarse por partes con lo de la quincena ya pagado, no lo pide otra vez", async () => {
    const id = await rent(false);
    const first = await pay("2026-09", 1, "2026-09-15", "2026-09-30");
    ok(await payRent(id, "2026-09-15", "2026-09-30"));
    ok(await db.from("fixed_expenses").update({ per_period: true }).eq("id", id).select("id"));
    expect(await getPendingPayments(db)).toEqual([]);
    expect((await spending(first, "2026-09-16")).available).toBe(900_000);

    const second = await pay("2026-09", 2, "2026-09-30", "2026-10-15");
    expect(await getPendingPayments(db)).toMatchObject([{ dueOn: "2026-10-14", amount: 300_000 }]);
    expect((await spending(second, "2026-09-30")).available).toBe(1_800_000);
  });

  it("si cambia de modo sin haber pagado, no pierde lo que ya tenía separado", async () => {
    const id = await rent(false);
    const first = await pay("2026-09", 1, "2026-09-15", "2026-09-30");
    for (const per_period of [true, false, true]) {
      ok(await db.from("fixed_expenses").update({ per_period }).eq("id", id).select("id"));
      const view = await spending(first, "2026-09-16");
      expect([view.protected, view.missing, view.available]).toEqual([300_000, 0, 900_000]);
    }
  });

  it("solo va con «Mitad y mitad» y sin tarjeta", async () => {
    const bad = await db
      .from("fixed_expenses")
      .insert({ name: "X", amount: 10, due_day: 1, split: "first", per_period: true });
    expect(bad.error?.code).toBe("23514");
  });
});

describe("ahorro separado que no se aportó", () => {
  async function goal(contribution: number) {
    const row = ok(
      await db
        .from("goals")
        .insert({ name: "Viaje", target_amount: 3_000_000, contribution, split: "half" })
        .select("id")
        .single(),
    );
    ok(
      await admin
        .from("goals")
        .update({ created_at: "2026-08-01T12:00:00Z" })
        .eq("id", row.id)
        .select("id"),
    );
    return ok(await db.from("pockets").select("id").eq("goal_id", row.id).single()).id;
  }
  const saved = async (id: string) =>
    Number(ok(await db.rpc("pocket_balances")).find((row) => row.pocket_id === id)?.balance ?? 0);

  it("pasa a la meta con el pago siguiente y se deshace si ese pago se borra", async () => {
    const id = await goal(200_000);
    const first = await pay("2026-09", 1, "2026-09-15", "2026-09-30");
    expect((await spending(first, "2026-09-15")).available).toBe(1_000_000);

    // Casi toda la plata está en efectivo: el ahorro sale de donde está.
    ok(
      await db.rpc("save_transfer", {
        p_from: "account",
        p_amount: 1_100_000,
        p_occurred_on: "2026-09-16",
      }),
    );
    const savings = await pendingSavings(db, user, first, "2026-09-30");
    expect(savings).toEqual([
      { pocketId: id, source: await pocket("account"), amount: 100_000 },
      { pocketId: id, source: await pocket("cash"), amount: 100_000 },
    ]);
    const second = await pay("2026-09", 2, "2026-09-30", "2026-10-15");
    expect(await moveSavings(db, { started_on: "2026-09-15" }, second, savings)).toBe(true);

    expect(await saved(id)).toBe(200_000);
    expect((await spending(second, "2026-09-30")).available).toBe(2_000_000);
    // La quincena cerrada conserva sus cifras.
    expect((await spending(first, "2026-09-30")).available).toBe(1_000_000);

    // Corregir el valor del pago no toca el ahorro; borrarlo, sí.
    ok({
      ...(await db.rpc("update_pay_period", {
        p_id: second,
        p_amount: 1_300_000,
        p_received_on: "2026-09-30",
      })),
      data: true,
    });
    expect(await saved(id)).toBe(200_000);
    const removed = await db.rpc("delete_pay_period", { p_id: second });
    expect(removed.error).toBeNull();
    expect(await saved(id)).toBe(0);
    expect((await spending(first, "2026-09-29")).available).toBe(1_000_000);
  });

  it("si ya lo aportó, no se repite; si se lo gastó, no se inventa", async () => {
    const id = await goal(200_000);
    const first = await pay("2026-09", 1, "2026-09-15", "2026-09-30");
    const account = await pocket("account");
    const move = ok(
      await db
        .from("movements")
        .insert({
          kind: "transfer",
          origin: "manual",
          amount: 200_000,
          occurred_on: "2026-09-15",
          pocket_id: account,
          to_pocket_id: id,
        })
        .select("id")
        .single(),
    );
    expect(await pendingSavings(db, user, first, "2026-09-30")).toEqual([]);
    ok(await db.from("movements").delete().eq("id", move.id).select("id"));

    const category = ok(
      await db.from("categories").select("id").eq("kind", "expense").limit(1).single(),
    );
    ok(
      await db
        .from("movements")
        .insert({
          kind: "expense",
          origin: "manual",
          amount: 1_040_000,
          occurred_on: "2026-09-20",
          pocket_id: account,
          category_id: category.id,
        })
        .select("id"),
    );
    expect(await pendingSavings(db, user, first, "2026-09-30")).toEqual([
      { pocketId: id, source: account, amount: 160_000 },
    ]);
  });
});
