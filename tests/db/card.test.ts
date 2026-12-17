import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { admin, createTestUser, deleteTestUsers } from "./local-supabase";

type TestUser = Awaited<ReturnType<typeof createTestUser>>;

let ana: TestUser;
const ids = { account: "", card: "", entretenimiento: "" };

function ok<T>(result: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (result.error) throw new Error(result.error.message);
  return result.data as NonNullable<T>;
}

async function balances() {
  const rows = ok(await ana.client.rpc("pocket_balances"));
  const find = (kind: string) =>
    rows.filter((row) => row.kind === kind).reduce((total, row) => total + Number(row.balance), 0);
  return { account: find("account"), pockets: find("fixed_expense"), debt: -find("credit_card") };
}

const iso = (date: Date) => date.toISOString().slice(0, 10);

/** Cada prueba arranca con 1.000.000 en la cuenta, 200.000 de deuda y sin gastos fijos. */
beforeEach(async () => {
  await admin.from("movements").delete().eq("user_id", ana.id).neq("origin", "opening_balance");
  await admin.from("fixed_expenses").delete().eq("user_id", ana.id);
});

beforeAll(async () => {
  ana = await createTestUser("Ana");
  ok(await ana.client.rpc("set_opening_balance", { p_kind: "account", p_amount: 1_000_000 }));
  ok(
    await ana.client.rpc("save_credit_card", {
      p_statement_day: 25,
      p_payment_day: 11,
      p_monthly_rate: 3,
      p_rate_is_estimated: true,
      p_debt: 200_000,
    }),
  );
  const pockets = ok(await ana.client.from("pockets").select("id, kind"));
  ids.account = pockets.find((pocket) => pocket.kind === "account")!.id;
  ids.card = pockets.find((pocket) => pocket.kind === "credit_card")!.id;
  const categories = ok(await ana.client.from("categories").select("id, name"));
  ids.entretenimiento = categories.find((category) => category.name === "Entretenimiento")!.id;
});

afterAll(deleteTestUsers);

describe("pagar la tarjeta", () => {
  it("baja la cuenta y la deuda por lo mismo y no es un gasto", async () => {
    const payment = ok(
      await ana.client
        .from("movements")
        .insert({
          kind: "transfer",
          origin: "manual",
          amount: 80_000,
          occurred_on: iso(new Date()),
          pocket_id: ids.account,
          to_pocket_id: ids.card,
        })
        .select("kind, category_id")
        .single(),
    );
    expect(payment).toEqual({ kind: "transfer", category_id: null });
    expect(await balances()).toMatchObject({ account: 920_000, debt: 120_000 });
  });
});

describe("cuadre de la tarjeta", () => {
  it("si el banco dice que se debe más, la diferencia es un gasto en la tarjeta", async () => {
    const difference = ok(
      await ana.client.rpc("reconcile_pocket", {
        p_kind: "credit_card",
        p_expected: -200_000,
        p_actual: -235_000,
      }),
    );
    expect(difference).toBe(-35_000);
    const row = ok(
      await ana.client
        .from("movements")
        .select("kind, amount, pocket_id")
        .eq("origin", "reconciliation")
        .single(),
    );
    expect(row).toEqual({ kind: "expense", amount: 35_000, pocket_id: ids.card });
    expect((await balances()).debt).toBe(235_000);
  });

  it("si dice que se debe menos, queda un ajuste a favor", async () => {
    ok(
      await ana.client.rpc("reconcile_pocket", {
        p_kind: "credit_card",
        p_expected: -200_000,
        p_actual: -150_000,
      }),
    );
    expect((await balances()).debt).toBe(150_000);
  });

  it("no cuadra si la deuda cambió mientras tanto, ni acepta saldo a favor", async () => {
    const stale = await ana.client.rpc("reconcile_pocket", {
      p_kind: "credit_card",
      p_expected: -199_000,
      p_actual: -235_000,
    });
    expect(stale.error?.code).toBe("PA409");
    const positive = await ana.client.rpc("reconcile_pocket", {
      p_kind: "credit_card",
      p_expected: -200_000,
      p_actual: 10_000,
    });
    expect(positive.error?.code).toBe("23514");
  });
});

describe("gasto fijo que se paga con la tarjeta", () => {
  async function createFixed(cardFrom: string | null) {
    return ok(
      await ana.client
        .from("fixed_expenses")
        .insert({
          name: "Netflix",
          amount: 45_000,
          due_day: 1,
          category_id: ids.entretenimiento,
          split: "half",
          card_from: cardFrom,
        })
        .select("id")
        .single(),
    ).id;
  }
  const lastMonth = () => {
    const today = new Date();
    return iso(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1)));
  };

  it("anota cada cobro una sola vez: sube la deuda y la cuenta con el bolsillo no cambia", async () => {
    await createFixed(lastMonth());
    const before = await balances();

    expect(ok(await ana.client.rpc("charge_card_fixed_expenses"))).toBe(2);
    expect(ok(await ana.client.rpc("charge_card_fixed_expenses"))).toBe(0);

    const after = await balances();
    expect(after.debt - before.debt).toBe(90_000);
    expect(after.account + after.pockets).toBe(before.account + before.pockets);
    expect(after.pockets).toBe(0);
  });

  it("el gasto queda en su categoría, cuelga del cobro y se borra con él", async () => {
    await createFixed(lastMonth());
    ok(await ana.client.rpc("charge_card_fixed_expenses"));

    const payments = ok(
      await ana.client
        .from("movements")
        .select("id, category_id, parent_id")
        .eq("kind", "expense")
        .eq("category_id", ids.entretenimiento),
    );
    expect(payments).toHaveLength(2);
    expect(payments.every((payment) => payment.parent_id !== null)).toBe(true);

    ok(await ana.client.from("movements").delete().eq("id", payments[0].parent_id!).select("id"));
    const left = ok(
      await ana.client.from("movements").select("id").eq("category_id", ids.entretenimiento),
    );
    expect(left).toHaveLength(1);
  });

  it("no cobra lo que se paga desde el bolsillo ni lo de antes de pasarlo a la tarjeta", async () => {
    await createFixed(null);
    expect(ok(await ana.client.rpc("charge_card_fixed_expenses"))).toBe(0);
    await admin.from("fixed_expenses").delete().eq("user_id", ana.id);

    const tomorrow = new Date(Date.now() + 86_400_000);
    await createFixed(iso(tomorrow));
    expect(ok(await ana.client.rpc("charge_card_fixed_expenses"))).toBe(0);
  });
});
