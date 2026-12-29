import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { admin, createTestUser, deleteTestUsers } from "./local-supabase";

/** Lo que ya estaba contado no se cuenta dos veces, y borrar algo no desaparece ni crea plata. */

type TestUser = Awaited<ReturnType<typeof createTestUser>>;

function ok<T>(result: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (result.error) throw new Error(result.error.message);
  return result.data as NonNullable<T>;
}

/** El día `offset` contado desde hoy en Bogotá. */
const day = (offset: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(
    new Date(Date.now() + offset * 86_400_000),
  );
const TODAY = day(0);
const PAY_ON = day(-40);
/** Terminó la configuración hace 30 días. */
const SETUP = day(-30);

let user: TestUser;
let cash = "";
let account = "";
let comida = "";
let ingresos = "";

const real = async (kind: "account" | "cash") =>
  Number(ok(await user.client.rpc("reconciliation_balance", { p_kind: kind })));
const countedOn = async (pocket: string, on: string) =>
  (await user.client.rpc("balance_counted_on", { p_pocket: pocket, p_on: on })).data;

async function start() {
  ok(
    await user.client.rpc("finish_onboarding", {
      p_pay_month: `${PAY_ON.slice(0, 7)}-01`,
      p_pay_slot: 1,
      p_expected_end_on: day(5),
    }),
  );
  await admin
    .from("pay_periods")
    .update({ created_at: `${SETUP}T12:00:00-05:00` })
    .eq("user_id", user.id);
}

async function add(
  amount: number,
  on: string,
  counted: string | null,
  kind: "expense" | "income" = "expense",
  pocket = cash,
) {
  return ok(
    await user.client
      .from("movements")
      .insert({
        kind,
        origin: "manual",
        amount,
        occurred_on: on,
        counted_on: counted,
        pocket_id: pocket,
        category_id: kind === "expense" ? comida : ingresos,
      })
      .select("id")
      .single(),
  ).id;
}

const remove = async (id: string) =>
  ok(await user.client.from("movements").delete().eq("id", id).select("id"));

/** Cuadra el efectivo con lo que hay de verdad. */
async function reconcile(actual: number) {
  ok(
    await user.client.rpc("reconcile_pocket", {
      p_kind: "cash",
      p_expected: await real("cash"),
      p_actual: actual,
    }),
  );
}

const reconciliations = async () =>
  ok(
    await user.client
      .from("movements")
      .select("id, kind, amount")
      .eq("origin", "reconciliation")
      .eq("pocket_id", cash),
  );

beforeEach(async () => {
  user = await createTestUser("Contada");
  await admin
    .from("profiles")
    .update({
      pay_frequency: "monthly",
      pay_days: [15],
      onboarding_step: 7,
      first_pay_on: PAY_ON,
      first_pay_amount: 300_000,
    })
    .eq("id", user.id);
  ok(await user.client.rpc("set_opening_balance", { p_kind: "account", p_amount: 500_000 }));
  ok(await user.client.rpc("set_opening_balance", { p_kind: "cash", p_amount: 50_000 }));
  const pockets = ok(await user.client.from("pockets").select("id, kind"));
  cash = pockets.find((pocket) => pocket.kind === "cash")!.id;
  account = pockets.find((pocket) => pocket.kind === "account")!.id;
  const categories = ok(await user.client.from("categories").select("id, name"));
  comida = categories.find((category) => category.name === "Comida")!.id;
  ingresos = categories.find((category) => category.name === "Otros ingresos")!.id;
});

afterAll(deleteTestUsers);

describe("un gasto olvidado que el cuadre ya descontó", () => {
  it("le pone nombre a lo sin registrar y no cambia el saldo", async () => {
    await start();
    await reconcile(25_000);
    expect(await countedOn(cash, day(-8))).toBe(TODAY);

    const id = await add(15_000, day(-8), TODAY);
    expect(await real("cash")).toBe(25_000);
    expect(await reconciliations()).toMatchObject([{ kind: "expense", amount: 10_000 }]);

    ok(await user.client.from("movements").update({ amount: 25_000 }).eq("id", id).select());
    expect(await real("cash")).toBe(25_000);
    expect(await reconciliations()).toEqual([]);
    // Aunque el cuadre quedó todo explicado, el día en que se contó se sigue sabiendo.
    expect(await countedOn(cash, day(-8))).toBe(TODAY);

    // Recordó de más: lo que sobra es un ingreso sin registrar.
    const other = await add(5_000, day(-9), TODAY);
    expect(await real("cash")).toBe(25_000);
    expect(await reconciliations()).toMatchObject([{ kind: "income", amount: 5_000 }]);

    await remove(other);
    await remove(id);
    expect(await real("cash")).toBe(25_000);
    expect(await reconciliations()).toMatchObject([{ kind: "expense", amount: 25_000 }]);
  });

  it("también con un ingreso", async () => {
    await start();
    await reconcile(80_000);
    await add(30_000, day(-3), TODAY, "income");
    expect(await real("cash")).toBe(80_000);
    expect(await reconciliations()).toEqual([]);
  });

  it("si se borra el cuadre, el gasto pasa a descontarse solo", async () => {
    await start();
    await reconcile(25_000);
    const id = await add(15_000, day(-8), TODAY);
    await remove((await reconciliations())[0].id);
    expect(await real("cash")).toBe(35_000);
    await remove(id);
    expect(await real("cash")).toBe(50_000);
  });

  it("sin contarlo antes, o si dice que no, se descuenta normal", async () => {
    await start();
    expect(await countedOn(cash, day(-8))).toBeNull();
    await add(10_000, day(-8), null);
    expect(await real("cash")).toBe(40_000);
  });
});

describe("un gasto de antes de configurar la app", () => {
  it("no cambia el saldo de hoy", async () => {
    await start();
    for (const on of [day(-60), day(-35), SETUP]) {
      expect(await countedOn(account, on)).toBe(SETUP);
      await add(40_000, on, SETUP, "expense", account);
      expect(await real("account")).toBe(500_000);
    }
    expect(await countedOn(account, day(-29))).toBeNull();
  });

  it("funciona aunque ese día no tuviera efectivo", async () => {
    ok(await user.client.rpc("set_opening_balance", { p_kind: "cash", p_amount: 0 }));
    await start();
    const id = await add(20_000, day(-35), SETUP);
    expect(await real("cash")).toBe(0);
    await remove(id);
    expect(await real("cash")).toBe(0);
  });
});

describe("borrar algo que tenía plata separada", () => {
  async function goal(amount: number) {
    const { id } = ok(
      await user.client
        .from("goals")
        .insert({
          name: "Computador",
          target_amount: 2_500_000,
          contribution: 100_000,
          split: "half",
        })
        .select("id")
        .single(),
    );
    const pocket = ok(await user.client.from("pockets").select("id").eq("goal_id", id).single());
    ok(await user.client.rpc("set_pocket_opening", { p_pocket: pocket.id, p_amount: amount }));
    return id;
  }

  it("una meta: lo que ya tenía vuelve a la cuenta", async () => {
    const id = await goal(300_000);
    await start();
    expect(await real("account")).toBe(800_000);
    ok(await user.client.from("goals").delete().eq("id", id).select("id"));
    expect(await real("account")).toBe(800_000);
  });

  it("una meta, en la configuración: se quita, porque la cuenta es solo lo disponible", async () => {
    const id = await goal(300_000);
    ok(await user.client.from("goals").delete().eq("id", id).select("id"));
    expect(await real("account")).toBe(500_000);
  });

  it("un gasto fijo rehecho en la configuración no se cuenta dos veces", async () => {
    const create = async () => {
      const { id } = ok(
        await user.client
          .from("fixed_expenses")
          .insert({ name: "Casa", amount: 700_000, due_day: 30, split: "half" })
          .select("id")
          .single(),
      );
      const pocket = ok(
        await user.client.from("pockets").select("id").eq("fixed_expense_id", id).single(),
      );
      ok(await user.client.rpc("set_pocket_opening", { p_pocket: pocket.id, p_amount: 100_000 }));
      return id;
    };
    ok(
      await user.client
        .from("fixed_expenses")
        .delete()
        .eq("id", await create())
        .select("id"),
    );
    expect(await real("account")).toBe(500_000);
    const id = await create();
    await start();
    expect(await real("account")).toBe(600_000);
    // Ya configurada, al borrarlo la plata sí vuelve a la cuenta.
    ok(await user.client.from("fixed_expenses").delete().eq("id", id).select("id"));
    expect(await real("account")).toBe(600_000);
  });
});
