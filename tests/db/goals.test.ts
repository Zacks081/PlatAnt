import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { admin, createTestUser, deleteTestUsers } from "./local-supabase";

type TestUser = Awaited<ReturnType<typeof createTestUser>>;

let ana: TestUser;
let beto: TestUser;
let account = "";
let cash = "";

function ok<T>(result: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (result.error) throw new Error(result.error.message);
  return result.data as NonNullable<T>;
}

const today = new Date().toISOString().slice(0, 10);

async function createGoal(
  user: TestUser,
  fields: { name?: string; target_date?: string | null; contribution?: number | null } = {},
) {
  return ok(
    await user.client
      .from("goals")
      .insert({
        name: "Viaje",
        target_amount: 1_200_000,
        target_date: "2027-06-30",
        split: "half",
        ...fields,
      })
      .select("id")
      .single(),
  ).id;
}

async function goalPocket(goalId: string) {
  return ok(await ana.client.from("pockets").select("id, name").eq("goal_id", goalId).single());
}

async function move(from: string, to: string, amount: number) {
  ok(
    await ana.client.from("movements").insert({
      kind: "transfer",
      origin: "manual",
      amount,
      occurred_on: today,
      pocket_id: from,
      to_pocket_id: to,
    }),
  );
}

const balanceOf = async (pocketId: string) =>
  Number(ok(await ana.client.rpc("pocket_balance", { p_pocket: pocketId })));
const realBalance = async (kind: "account" | "cash") =>
  Number(ok(await ana.client.rpc("reconciliation_balance", { p_kind: kind })));

beforeAll(async () => {
  ana = await createTestUser("Ana");
  beto = await createTestUser("Beto");
  ok(await ana.client.rpc("set_opening_balance", { p_kind: "account", p_amount: 1_000_000 }));
  ok(await ana.client.rpc("set_opening_balance", { p_kind: "cash", p_amount: 200_000 }));
  const pockets = ok(await ana.client.from("pockets").select("id, kind"));
  account = pockets.find((pocket) => pocket.kind === "account")!.id;
  cash = pockets.find((pocket) => pocket.kind === "cash")!.id;
});

/** Cada prueba arranca sin metas, con 1.000.000 en la cuenta y 200.000 en efectivo. */
beforeEach(async () => {
  await admin.from("goals").delete().eq("user_id", ana.id);
  await admin.from("movements").delete().eq("user_id", ana.id).neq("origin", "opening_balance");
});

afterAll(deleteTestUsers);

describe("metas", () => {
  it("al crearla, tiene su bolsillo vacío con su nombre", async () => {
    const pocket = await goalPocket(await createGoal(ana));
    expect(pocket.name).toBe("Viaje");
    expect(await balanceOf(pocket.id)).toBe(0);
  });

  it("sin fecha exige aporte fijo", async () => {
    const result = await ana.client
      .from("goals")
      .insert({ name: "Colchón", target_amount: 1_000_000, target_date: null, split: "half" });
    expect(result.error).not.toBeNull();
    await createGoal(ana, { name: "Colchón", target_date: null, contribution: 50_000 });
  });

  it("aportar baja la cuenta pero no su saldo real: la plata sigue ahí, guardada", async () => {
    const pocket = await goalPocket(await createGoal(ana));
    await move(account, pocket.id, 100_000);
    expect(await balanceOf(pocket.id)).toBe(100_000);
    expect(await balanceOf(account)).toBe(900_000);
    expect(await realBalance("account")).toBe(1_000_000);
  });

  it("dos metas guardan sus aportes y retiros por separado", async () => {
    const trip = await goalPocket(await createGoal(ana));
    const fund = await goalPocket(
      await createGoal(ana, { name: "Colchón", target_date: null, contribution: 50_000 }),
    );
    await move(account, trip.id, 100_000);
    await move(cash, fund.id, 50_000);
    await move(trip.id, account, 30_000);
    expect(await balanceOf(trip.id)).toBe(70_000);
    expect(await balanceOf(fund.id)).toBe(50_000);
    expect(await realBalance("cash")).toBe(200_000);
    const funds = await ana.client.rpc("fixed_pocket_funds", { p_pocket: fund.id, p_kind: "cash" });
    expect(Number(ok(funds))).toBe(50_000);
  });

  it("al editarla, su bolsillo cambia de nombre", async () => {
    const id = await createGoal(ana);
    ok(await ana.client.from("goals").update({ name: "Viaje a Cartagena" }).eq("id", id));
    expect((await goalPocket(id)).name).toBe("Viaje a Cartagena");
  });

  it("al borrarla, lo ahorrado vuelve a la cuenta", async () => {
    const id = await createGoal(ana);
    const pocket = await goalPocket(id);
    await move(account, pocket.id, 100_000);
    ok(await ana.client.from("goals").delete().eq("id", id));
    expect(await balanceOf(account)).toBe(1_000_000);
    const left = ok(await ana.client.from("pockets").select("id").eq("kind", "goal"));
    expect(left).toHaveLength(0);
  });

  it("nadie más ve ni aporta a la meta", async () => {
    const pocket = await goalPocket(await createGoal(ana));
    const seen = ok(await beto.client.from("pockets").select("id").eq("id", pocket.id));
    expect(seen).toHaveLength(0);
    const beto_account = ok(
      await beto.client.from("pockets").select("id").eq("kind", "account").single(),
    ).id;
    const result = await beto.client.from("movements").insert({
      kind: "transfer",
      origin: "manual",
      amount: 1,
      occurred_on: today,
      pocket_id: beto_account,
      to_pocket_id: pocket.id,
    });
    expect(result.error).not.toBeNull();
  });
});
