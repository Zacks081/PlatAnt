import { afterAll, describe, expect, it } from "vitest";

import { periodSpending, spendingInputsSchema } from "@/lib/pay-periods/spending";

import { createTestUser, deleteTestUsers } from "./local-supabase";

type User = Awaited<ReturnType<typeof createTestUser>>;
function ok<T>(result: { data: T; error: { message: string } | null }) {
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

async function ledger(user: User) {
  const pockets = ok(await user.client.from("pockets").select("id, kind"))!;
  const categories = ok(await user.client.from("categories").select("id,kind"))!;
  return {
    account: pockets.find((row) => row.kind === "account")!.id,
    cash: pockets.find((row) => row.kind === "cash")!.id,
    expense: categories.find((row) => row.kind === "expense")!.id,
    income: categories.find((row) => row.kind === "income")!.id,
  };
}

async function pay(user: User, slot: 1 | 2, date: string, amount: number) {
  return ok(
    await user.client.rpc("open_pay_period", {
      p_amount: amount,
      p_pay_slot: slot,
      p_pay_month: "2026-10-01",
      p_received_on: date,
      p_expected_end_on: slot === 1 ? "2026-10-30" : "2026-11-13",
    }),
  )!;
}

async function report(user: User, id: string, date = "2026-10-17") {
  return periodSpending(
    spendingInputsSchema.parse(
      ok(
        await user.client.rpc("period_spending_inputs", {
          p_period: id,
          p_today: date,
        }),
      ),
    ),
  );
}

async function fixed(user: User, category: string) {
  return ok(
    await user.client
      .from("fixed_expenses")
      .insert({
        category_id: category,
        name: "Servicio sintético",
        amount: 240,
        due_day: 20,
        split: "first",
        created_at: "2026-09-01T12:00:00Z",
      })
      .select("id")
      .single(),
  )!.id;
}

afterAll(deleteTestUsers);

describe("presupuestos y cierre", () => {
  it("un tope, un gasto y un pago fijo conservan el cálculo acordado", async () => {
    const user = await createTestUser("Presupuesto");
    const ids = await ledger(user);
    const obligation = await fixed(user, ids.expense);
    const id = await pay(user, 1, "2026-10-15", 900);
    expect(await report(user, id)).toMatchObject({
      liquid: 900,
      available: 660,
      protected: 240,
      missing: 0,
    });
    ok(
      await user.client.rpc("save_period_budget", {
        p_period: id,
        p_category: ids.expense,
        p_amount: 180,
      }),
    );
    expect(await report(user, id)).toMatchObject({ available: 660, unassigned: 480 });
    ok(
      await user.client.from("movements").insert({
        kind: "expense",
        amount: 50,
        pocket_id: ids.account,
        category_id: ids.expense,
        occurred_on: "2026-10-16",
      }),
    );
    const afterSpend = await report(user, id);
    expect(afterSpend).toMatchObject({ available: 610, spent: 50 });
    expect(afterSpend.categories[0]).toMatchObject({ planned: 180, remainder: 130 });
    ok(
      await user.client.rpc("pay_fixed_expense", {
        p_fixed_expense: obligation,
        p_amount: 240,
        p_occurred_on: "2026-10-17",
        p_due_on: "2026-10-20",
      }),
    );
    expect(await report(user, id)).toMatchObject({
      liquid: 610,
      protected: 0,
      missing: 0,
      available: 610,
      fixedPaid: 240,
      spent: 50,
    });
  });

  it("separa cambios de saldo de consumo y recalcula el cierre al corregir gastos", async () => {
    const user = await createTestUser("Cierre");
    const ids = await ledger(user);
    const first = await pay(user, 1, "2026-10-15", 900);
    ok(
      await user.client.from("movements").insert([
        {
          kind: "transfer",
          origin: "manual",
          amount: 100,
          pocket_id: ids.account,
          to_pocket_id: ids.cash,
          occurred_on: "2026-10-16",
        },
        {
          kind: "expense",
          origin: "reconciliation",
          amount: 20,
          pocket_id: ids.cash,
          occurred_on: "2026-10-17",
        },
        {
          kind: "income",
          origin: "manual",
          amount: 30,
          pocket_id: ids.account,
          category_id: ids.income,
          occurred_on: "2026-10-17",
        },
      ]),
    );
    const expense = ok(
      await user.client
        .from("movements")
        .insert({
          kind: "expense",
          amount: 50,
          pocket_id: ids.cash,
          category_id: ids.expense,
          occurred_on: "2026-10-17",
        })
        .select("id")
        .single(),
    )!;
    const second = await pay(user, 2, "2026-10-27", 800);
    expect(await report(user, first, "2026-10-29")).toMatchObject({
      nextStart: "2026-10-27",
      asOf: "2026-10-26",
      available: 860,
      spent: 50,
      reconciled: -20,
    });
    expect(await report(user, second, "2026-10-29")).toMatchObject({
      available: 1660,
      received: 800,
      spent: 0,
    });
    ok(await user.client.from("movements").update({ amount: 70 }).eq("id", expense.id));
    expect(await report(user, first, "2026-10-29")).toMatchObject({ available: 840, spent: 70 });
    expect(await report(user, second, "2026-10-29")).toMatchObject({ available: 1640, spent: 0 });
    ok(await user.client.from("movements").delete().eq("id", expense.id));
    expect(await report(user, first, "2026-10-29")).toMatchObject({ available: 910, spent: 0 });
  });

  it("arrastra el faltante de una obligación vencida y permite saldo negativo", async () => {
    const user = await createTestUser("Faltante");
    const ids = await ledger(user);
    await fixed(user, ids.expense);
    const first = await pay(user, 1, "2026-10-15", 100);
    expect(await report(user, first)).toMatchObject({
      protected: 100,
      missing: 140,
      available: -140,
    });
    const next = await pay(user, 2, "2026-10-29", 200);
    expect(await report(user, next, "2026-10-29")).toMatchObject({ received: 200, available: 60 });
  });

  it("copia el tope completo y conserva el sobrante real al recibir el siguiente sueldo", async () => {
    const user = await createTestUser("Topes");
    const ids = await ledger(user);
    const first = await pay(user, 1, "2026-10-15", 40_000);
    expect((await report(user, first)).categories).toEqual([]);
    const budget = { p_period: first, p_category: ids.expense, p_amount: 30_000 };
    ok(await user.client.rpc("save_period_budget", budget));
    ok(
      await user.client.from("movements").insert({
        kind: "expense",
        amount: 15_000,
        pocket_id: ids.account,
        category_id: ids.expense,
        occurred_on: "2026-10-16",
      }),
    );

    const next = await pay(user, 2, "2026-10-30", 100_000);
    const closing = await report(user, first, "2026-10-30");
    const opened = await report(user, next, "2026-10-30");
    expect(closing.available).toBe(25_000);
    expect(closing.categories).toMatchObject([
      { category_id: ids.expense, planned: 30_000, spent: 15_000, remainder: 15_000 },
    ]);
    expect(opened).toMatchObject({ available: 125_000, received: 100_000, spent: 0 });
    expect(opened.categories).toMatchObject([
      { category_id: ids.expense, planned: 30_000, spent: 0, remainder: 30_000 },
    ]);

    ok(
      await user.client.rpc("save_period_budget", { ...budget, p_period: next, p_amount: 20_000 }),
    );
    expect((await report(user, next, "2026-10-30")).planned).toBe(20_000);
    expect((await report(user, first, "2026-10-30")).planned).toBe(30_000);
  });

  it("excluye del nuevo plan las categorías archivadas y los topes quitados", async () => {
    const user = await createTestUser("TopesInactivos");
    const categories = ok(
      await user.client.from("categories").select("id").eq("kind", "expense").limit(2),
    )!;
    const [archived, removed] = categories;
    const first = await pay(user, 1, "2026-10-15", 900);
    for (const category of categories) {
      ok(
        await user.client.rpc("save_period_budget", {
          p_period: first,
          p_category: category.id,
          p_amount: 180,
        }),
      );
    }
    ok(
      await user.client
        .from("categories")
        .update({ archived_at: "2026-10-17T12:00:00Z" })
        .eq("id", archived.id),
    );
    ok(
      await user.client.rpc("save_period_budget", {
        p_period: first,
        p_category: removed.id,
        p_amount: 0,
      }),
    );

    const next = await pay(user, 2, "2026-10-30", 800);
    expect((await report(user, next, "2026-10-30")).categories).toEqual([]);
    expect((await report(user, first, "2026-10-30")).categories).toMatchObject([
      { category_id: archived.id, planned: 180 },
    ]);
  });

  it("mantiene el faltante si llega otro sueldo antes de vencer el gasto", async () => {
    const user = await createTestUser("Anticipo");
    const ids = await ledger(user);
    await fixed(user, ids.expense);
    await pay(user, 1, "2026-10-15", 100);
    const next = await pay(user, 2, "2026-10-18", 200);
    expect(await report(user, next, "2026-10-18")).toMatchObject({ liquid: 300, available: 60 });
  });

  it("si dos pagos llegan el mismo día, el cierre incluye su sueldo y excluye el siguiente", async () => {
    const user = await createTestUser("Mismodia");
    const first = await pay(user, 1, "2026-10-15", 900);
    const second = await pay(user, 2, "2026-10-15", 800);
    expect(await report(user, first)).toMatchObject({
      asOf: "2026-10-15",
      available: 900,
      received: 900,
    });
    expect(await report(user, second)).toMatchObject({ available: 1700, received: 800 });
  });

  it("aísla por usuario, permite editar el tope y rechaza una categoría de ingreso", async () => {
    const owner = await createTestUser("Titular");
    const other = await createTestUser("Otra");
    const ids = await ledger(owner);
    const id = await pay(owner, 1, "2026-10-15", 900);
    const budget = { p_period: id, p_category: ids.expense, p_amount: 180 };
    ok(await owner.client.rpc("save_period_budget", budget));
    ok(await owner.client.rpc("save_period_budget", { ...budget, p_amount: 200 }));
    expect(ok(await owner.client.from("period_budgets").select("amount"))).toEqual([
      { amount: 200 },
    ]);
    expect(ok(await other.client.from("period_budgets").select("amount"))).toEqual([]);
    expect(
      ok(await other.client.rpc("period_spending_inputs", { p_period: id, p_today: "2026-10-18" })),
    ).toBeNull();
    expect((await other.client.rpc("save_period_budget", budget)).error).toBeTruthy();
    expect(
      (await owner.client.rpc("save_period_budget", { ...budget, p_category: ids.income })).error,
    ).toBeTruthy();
    ok(await owner.client.rpc("save_period_budget", { ...budget, p_amount: 0 }));
    expect(ok(await owner.client.from("period_budgets").select("amount"))).toEqual([]);
  });
});
