import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { admin, createTestUser, deleteTestUsers } from "./local-supabase";

type TestUser = Awaited<ReturnType<typeof createTestUser>>;

let ana: TestUser;
let beto: TestUser;
let account = "";

function ok<T>(result: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (result.error) throw new Error(result.error.message);
  return result.data as NonNullable<T>;
}

const iso = (date: Date) => date.toISOString().slice(0, 10);

async function createDebt(user: TestUser, name = "Préstamo de Laura", amount = 600_000) {
  return ok(
    await user.client
      .from("debts")
      .insert({
        name,
        original_amount: amount,
        installment_amount: 100_000,
        payment_day: 30,
        installments_remaining: 6,
        payment_type: "monthly",
        split: "half",
      })
      .select("id")
      .single(),
  ).id;
}

async function debtPocket(debtId: string) {
  return ok(await ana.client.from("pockets").select("id, name").eq("debt_id", debtId).single());
}

async function balanceOf(pocketId: string) {
  return Number(ok(await ana.client.rpc("pocket_balance", { p_pocket: pocketId })));
}

beforeAll(async () => {
  ana = await createTestUser("Ana");
  beto = await createTestUser("Beto");
  ok(await ana.client.rpc("set_opening_balance", { p_kind: "account", p_amount: 1_000_000 }));
  account = ok(await ana.client.from("pockets").select("id").eq("kind", "account").single()).id;
});

/** Cada prueba arranca sin deudas y con 1.000.000 en la cuenta. */
beforeEach(async () => {
  await admin.from("debts").delete().eq("user_id", ana.id);
  await admin.from("movements").delete().eq("user_id", ana.id).neq("origin", "opening_balance");
});

afterAll(deleteTestUsers);

describe("bolsillo de una deuda", () => {
  it("al crearla, su bolsillo empieza con lo que se debe, en negativo", async () => {
    const pocket = await debtPocket(await createDebt(ana));
    expect(pocket.name).toBe("Préstamo de Laura");
    expect(await balanceOf(pocket.id)).toBe(-600_000);
  });

  it("varias deudas tienen cada una su bolsillo", async () => {
    await createDebt(ana, "Préstamo de Laura");
    await createDebt(ana, "Crédito del banco", 2_000_000);
    const pockets = ok(await ana.client.from("pockets").select("id").eq("kind", "debt"));
    expect(pockets).toHaveLength(2);
  });

  it("al editarla cambian el nombre del bolsillo y lo que se debía", async () => {
    const id = await createDebt(ana);
    ok(
      await ana.client
        .from("debts")
        .update({ name: "Préstamo de mamá", original_amount: 450_000 })
        .eq("id", id),
    );
    const pocket = await debtPocket(id);
    expect(pocket.name).toBe("Préstamo de mamá");
    expect(await balanceOf(pocket.id)).toBe(-450_000);
  });
});

describe("pagar una deuda", () => {
  it("es un traslado: baja la cuenta y la deuda por lo mismo", async () => {
    const pocket = await debtPocket(await createDebt(ana));
    ok(
      await ana.client.from("movements").insert({
        kind: "transfer",
        origin: "manual",
        amount: 100_000,
        occurred_on: iso(new Date()),
        pocket_id: account,
        to_pocket_id: pocket.id,
      }),
    );
    expect(await balanceOf(pocket.id)).toBe(-500_000);
    expect(await balanceOf(account)).toBe(900_000);
  });

  it("al borrar la deuda, sus pagos quedan como gastos y la cuenta no cambia", async () => {
    const id = await createDebt(ana);
    const pocket = await debtPocket(id);
    const payment = ok(
      await ana.client
        .from("movements")
        .insert({
          kind: "transfer",
          origin: "manual",
          amount: 100_000,
          occurred_on: iso(new Date()),
          pocket_id: account,
          to_pocket_id: pocket.id,
        })
        .select("id")
        .single(),
    );
    ok(await ana.client.from("debts").delete().eq("id", id));

    const kept = ok(
      await ana.client
        .from("movements")
        .select("kind, to_pocket_id, description, categories(name)")
        .eq("id", payment.id)
        .single(),
    );
    expect(kept).toEqual({
      kind: "expense",
      to_pocket_id: null,
      description: "Pago de Préstamo de Laura",
      categories: { name: "Deudas" },
    });
    expect(await balanceOf(account)).toBe(900_000);
    expect(ok(await ana.client.from("pockets").select("id").eq("kind", "debt"))).toHaveLength(0);
  });
});

describe("cuadre de una deuda", () => {
  it("si quien presta dice que se debe más, la diferencia es un gasto en la deuda", async () => {
    const id = await createDebt(ana);
    const difference = ok(
      await ana.client.rpc("reconcile_debt", {
        p_debt: id,
        p_expected: -600_000,
        p_actual: -630_000,
      }),
    );
    expect(difference).toBe(-30_000);
    expect(await balanceOf((await debtPocket(id)).id)).toBe(-630_000);
  });

  it("no cuadra si el saldo cambió mientras tanto", async () => {
    const id = await createDebt(ana);
    const { error } = await ana.client.rpc("reconcile_debt", {
      p_debt: id,
      p_expected: -500_000,
      p_actual: -630_000,
    });
    expect(error?.code).toBe("PA409");
  });

  it("nadie cuadra la deuda de otra persona", async () => {
    const id = await createDebt(ana);
    const { error } = await beto.client.rpc("reconcile_debt", {
      p_debt: id,
      p_expected: -600_000,
      p_actual: 0,
    });
    expect(error?.code).toBe("P0002");
  });
});
