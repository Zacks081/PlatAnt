import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { admin, createTestUser, deleteTestUsers } from "./local-supabase";

/**
 * La configuración inicial nueva: la cuenta es solo lo disponible y lo que ya estaba separado se
 * suma aparte, y
 * «Empezar» abre la quincena del último pago sin contar ese pago dos veces.
 */

type TestUser = Awaited<ReturnType<typeof createTestUser>>;

function ok<T>(result: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (result.error) throw new Error(result.error.message);
  return result.data as NonNullable<T>;
}

const iso = (date: Date) => date.toISOString().slice(0, 10);

/** Hoy en Bogotá, y un último pago del día 15 que ya pasó (este mes o el anterior). */
const todayIso = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(
  new Date(),
);
const today = new Date(`${todayIso}T00:00:00Z`);
const payDate = new Date(
  Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - (today.getUTCDate() > 21 ? 0 : 1), 15),
);
const PAY_ON = iso(payDate);
const PAY_MONTH = `${PAY_ON.slice(0, 7)}-01`;
const NEXT_PAY = iso(new Date(Date.UTC(payDate.getUTCFullYear(), payDate.getUTCMonth() + 1, 15)));
const LAST_PAY = 1_400_000;
const PERIOD = { p_pay_month: PAY_MONTH, p_pay_slot: 1, p_expected_end_on: NEXT_PAY };

let user: TestUser;

async function pockets() {
  return ok(await user.client.rpc("pocket_balances"));
}

async function balanceOf(kind: string) {
  return Number((await pockets()).find((row) => row.kind === kind)?.balance ?? 0);
}

/** El total de la cuenta en el banco: lo libre más lo separado en los bolsillos. */
async function bankAccount() {
  return Number(ok(await user.client.rpc("reconciliation_balance", { p_kind: "account" })));
}

/** Un gasto fijo que vence en la quincena del último pago (el 18), y su bolsillo. */
async function fixedExpense(amount: number) {
  const expense = ok(
    await user.client
      .from("fixed_expenses")
      .insert({ name: "Servicios", amount, due_day: 18, split: "half" })
      .select("id")
      .single(),
  );
  // Existía desde antes del pago: si naciera hoy, el vencimiento del 18 ya habría pasado.
  await admin
    .from("fixed_expenses")
    .update({ created_at: `${PAY_ON}T00:00:00-05:00` })
    .eq("id", expense.id);
  const pocket = ok(
    await user.client.from("pockets").select("id").eq("fixed_expense_id", expense.id).single(),
  );
  return pocket.id;
}

beforeEach(async () => {
  user = await createTestUser("Nueva");
  // Pago mensual el 15: la quincena va del pago al siguiente, sin repartos.
  await admin
    .from("profiles")
    .update({
      pay_frequency: "monthly",
      pay_days: [15],
      onboarding_step: 7,
      first_pay_on: PAY_ON,
      first_pay_amount: LAST_PAY,
    })
    .eq("id", user.id);
  ok(await user.client.rpc("set_opening_balance", { p_kind: "account", p_amount: 1_000_000 }));
});

afterAll(deleteTestUsers);

describe("lo que ya estaba separado", () => {
  it("se suma aparte: lo disponible en la cuenta no cambia", async () => {
    const pocket = await fixedExpense(180_000);
    ok(await user.client.rpc("set_pocket_opening", { p_pocket: pocket, p_amount: 100_000 }));

    expect(await balanceOf("account")).toBe(1_000_000);
    expect(await bankAccount()).toBe(1_100_000);

    // Cambiarlo ajusta la diferencia, no la suma otra vez.
    ok(await user.client.rpc("set_pocket_opening", { p_pocket: pocket, p_amount: 40_000 }));
    expect(await balanceOf("account")).toBe(1_000_000);
    expect(await bankAccount()).toBe(1_040_000);
  });

  it("solo se pone durante la configuración", async () => {
    const pocket = await fixedExpense(180_000);
    await admin.from("profiles").update({ onboarding_completed: true }).eq("id", user.id);
    const { error } = await user.client.rpc("set_pocket_opening", {
      p_pocket: pocket,
      p_amount: 1_000,
    });
    expect(error?.code).toBe("PA403");
  });
});

describe("Empezar", () => {
  it("abre la quincena del último pago sin contarlo dos veces", async () => {
    ok(await user.client.rpc("finish_onboarding", PERIOD));

    // El pago ya estaba dentro de lo que tenía en el banco.
    expect(await bankAccount()).toBe(1_000_000);
    const period = ok(
      await user.client
        .from("pay_periods")
        .select("started_on, amount_received, expected_end_on")
        .single(),
    );
    expect(period).toEqual({
      started_on: PAY_ON,
      amount_received: LAST_PAY,
      expected_end_on: NEXT_PAY,
    });
    const profile = ok(
      await user.client
        .from("profiles")
        .select("onboarding_completed, first_pay_on, first_pay_amount")
        .single(),
    );
    expect(profile).toEqual({
      onboarding_completed: true,
      first_pay_on: null,
      first_pay_amount: null,
    });

    // Los saldos iniciales quedan del día anterior al pago.
    const openings = ok(
      await user.client
        .from("movements")
        .select("kind, amount, occurred_on")
        .eq("origin", "opening_balance"),
    );
    expect(openings).toEqual([
      {
        kind: "expense",
        amount: LAST_PAY - 1_000_000,
        occurred_on: iso(new Date(payDate.getTime() - 86_400_000)),
      },
    ]);

    // No se puede terminar dos veces.
    expect((await user.client.rpc("finish_onboarding", PERIOD)).error?.code).toBe("PA409");
  });

  it("lo separado cuenta para la primera quincena: solo se completa lo que falta", async () => {
    const pocket = await fixedExpense(180_000);
    ok(await user.client.rpc("set_pocket_opening", { p_pocket: pocket, p_amount: 100_000 }));
    ok(await user.client.rpc("finish_onboarding", PERIOD));

    const fixed = (await pockets()).find((row) => row.pocket_id === pocket);
    expect(Number(fixed?.balance)).toBe(180_000);
    expect(await bankAccount()).toBe(1_100_000);
  });

  it("lo separado para una deuda queda en la cuenta, donde la app lo reserva", async () => {
    ok(
      await user.client.from("debts").insert({
        name: "Préstamo",
        original_amount: 500_000,
        installment_amount: 50_000,
        payment_day: 20,
        installments_remaining: 10,
        opening_separated: 50_000,
      }),
    );
    ok(await user.client.rpc("finish_onboarding", PERIOD));
    expect(await bankAccount()).toBe(1_050_000);
  });

  it("si ya estaba todo separado, no separa más", async () => {
    const pocket = await fixedExpense(180_000);
    ok(await user.client.rpc("set_pocket_opening", { p_pocket: pocket, p_amount: 300_000 }));
    ok(await user.client.rpc("finish_onboarding", PERIOD));

    const fixed = (await pockets()).find((row) => row.pocket_id === pocket);
    expect(Number(fixed?.balance)).toBe(300_000);
  });

  it("pasa los presupuestos a la quincena y los borra de las categorías", async () => {
    const category = ok(
      await user.client.from("categories").select("id").eq("name", "Comida").single(),
    );
    ok(
      await user.client
        .from("categories")
        .update({ opening_budget: 300_000 })
        .eq("id", category.id),
    );
    const periodId = ok(await user.client.rpc("finish_onboarding", PERIOD));

    const budgets = ok(
      await user.client
        .from("period_budgets")
        .select("category_id, amount")
        .eq("pay_period_id", periodId),
    );
    expect(budgets).toEqual([{ category_id: category.id, amount: 300_000 }]);
    const left = ok(
      await user.client.from("categories").select("id").not("opening_budget", "is", null),
    );
    expect(left).toEqual([]);
  });
});

describe("vista previa del resumen", () => {
  it("da las cifras de la primera quincena y no deja nada guardado", async () => {
    const pocket = await fixedExpense(180_000);
    ok(await user.client.rpc("set_pocket_opening", { p_pocket: pocket, p_amount: 100_000 }));

    const preview = ok(
      await user.client.rpc("preview_first_period", { ...PERIOD, p_today: todayIso }),
    ) as { received: number; protected: number; missing: number };
    expect(preview.received).toBe(LAST_PAY);
    expect(preview.protected + preview.missing).toBe(180_000);

    expect(ok(await user.client.from("pay_periods").select("id"))).toEqual([]);
    expect(await balanceOf("account")).toBe(1_000_000);
    const profile = ok(await user.client.from("profiles").select("onboarding_completed").single());
    expect(profile.onboarding_completed).toBe(false);
  });
});
