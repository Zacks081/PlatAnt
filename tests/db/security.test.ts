import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { getSummary } from "@/lib/assistant/insights";
import { isRecentRecovery } from "@/lib/auth/recovery";
import { toCurrentUser } from "@/lib/auth/session";
import type { Db } from "@/lib/movements/data";
import type { Database } from "@/lib/supabase/database.types";

import {
  admin,
  anonymousClient,
  createTestUser,
  deleteTestUsers,
  lastEmailLink,
  listFunctions,
  recoveryClient,
} from "./local-supabase";

vi.mock("server-only", () => ({}));

/**
 * La revisión de seguridad, tabla por tabla. Si se crea una tabla, TypeScript obliga a sumarla
 * aquí, y la primera prueba obliga a que Ana tenga datos en ella.
 */
type Table = keyof Database["public"]["Tables"];
const OWNER: Record<Table, "user_id" | "id" | null> = {
  ai_insights: "user_id",
  alert_settings: "user_id",
  categories: "user_id",
  chat_messages: "user_id",
  credit_cards: "user_id",
  debts: "user_id",
  fixed_expenses: "user_id",
  goals: "user_id",
  installment_plans: "user_id",
  movements: "user_id",
  pay_periods: "user_id",
  period_budgets: "user_id",
  pockets: "user_id",
  profiles: "id",
  push_subscriptions: "user_id",
  rate_limits: null, // Solo del servidor: no tiene dueño y nadie más la ve.
  sent_alerts: "user_id",
  set_asides: "user_id",
};
const OWNED = Object.entries(OWNER).filter(([, owner]) => owner) as [Table, "user_id" | "id"][];
const TABLES = Object.keys(OWNER) as Table[];

// Los nombres de tabla son variables: se consulta sin los tipos de cada una.
const loose = (client: unknown) => client as SupabaseClient;

let ana: Awaited<ReturnType<typeof createTestUser>>;
let beto: Awaited<ReturnType<typeof createTestUser>>;

function ok<T>(result: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (result.error) throw new Error(result.error.message);
  return result.data as NonNullable<T>;
}

const rowsOf = async (table: Table, owner: string, id = ana.id) =>
  ok(await loose(admin).from(table).select("*").eq(owner, id));

/** Ana con datos en todas las tablas. */
async function fillEverything() {
  const db = ana.client;
  ok(await db.from("fixed_expenses").insert({ name: "Arriendo", amount: 600_000, due_day: 28, created_at: "2026-08-01T12:00:00Z", split: "half" }).select("id")); // prettier-ignore
  ok(await db.from("goals").insert({ name: "Viaje", target_amount: 3_000_000, contribution: 90_000, split: "half" }).select("id")); // prettier-ignore
  ok(await db.from("debts").insert({ name: "Moto", original_amount: 900_000, payment_type: "monthly", installment_amount: 100_000, payment_day: 10, installments_remaining: 9, split: "half" }).select("id")); // prettier-ignore
  const card = await db.rpc("save_credit_card", {
    p_statement_day: 15,
    p_payment_day: 28,
    p_monthly_rate: 3,
    p_rate_is_estimated: true,
    p_debt: 0,
  });
  expect(card.error).toBeNull();
  const { id: cardId } = ok(await db.from("credit_cards").select("id").single());
  ok(
    await db
      .from("installment_plans")
      .insert({
        name: "Avance",
        kind: "advance",
        principal: 400_000,
        installments_count: 4,
        credit_card_id: cardId,
        is_initial: true,
      }) // prettier-ignore
      .select("id"),
  );
  const period = ok(
    await db.rpc("open_pay_period", {
      p_amount: 1_200_000,
      p_received_on: "2026-10-15",
      p_pay_month: "2026-10-01",
      p_pay_slot: 1,
      p_expected_end_on: "2026-10-30",
    }),
  );
  const category = ok(await db.from("categories").select("id").eq("name", "Comida").single()).id;
  const budget = { p_period: period, p_category: category, p_amount: 80_000 };
  expect((await db.rpc("save_period_budget", budget)).error).toBeNull();
  const account = ok(await db.from("pockets").select("id").eq("kind", "account").single()).id;
  ok(
    await db
      .from("movements")
      .insert({
        kind: "expense",
        origin: "manual",
        amount: 12_345,
        occurred_on: "2026-10-16",
        pocket_id: account,
        category_id: category,
        description: "descripción secreta",
      }) // prettier-ignore
      .select("id"),
  );
  ok(
    await db.from("ai_insights").insert({ on_date: "2026-10-16", kind: "first" }).select("on_date"),
  );
  expect((await db.from("alert_settings").upsert({ days_before: 3 })).error).toBeNull();
  ok(await db.from("chat_messages").insert({ role: "user", body: "hola", on_date: "2026-10-16" }).select("id")); // prettier-ignore
  ok(await db.from("push_subscriptions").insert({ endpoint: `https://fcm.googleapis.com/${ana.id}`, p256dh: "p", auth: "a" }).select("id")); // prettier-ignore
  expect((await admin.from("sent_alerts").insert({ user_id: ana.id, key: "x" })).error).toBeNull();
}

beforeAll(async () => {
  [ana, beto] = await Promise.all([createTestUser("Ana"), createTestUser("Beto")]);
  await fillEverything();
});
afterAll(deleteTestUsers);

describe("tabla por tabla", () => {
  it.each(OWNED)(
    "%s: otra persona no lee, cambia, borra ni crea datos de Ana",
    async (table, owner) => {
      const before = await rowsOf(table, owner);
      expect(before.length, "Ana debe tener datos aquí").toBeGreaterThan(0);
      const other = loose(beto.client).from(table);

      const read = await other.select("*").eq(owner, ana.id);
      expect(read.data ?? []).toEqual([]);

      // Cambiar cualquier columna que Ana tenga, por el valor que ya tiene o por otro dueño.
      for (const column of Object.keys(before[0])) {
        const value = column === owner ? beto.id : before[0][column];
        await other.update({ [column]: value } as never).eq(owner, ana.id);
      }
      await other.delete().eq(owner, ana.id);
      expect(await rowsOf(table, owner)).toEqual(before);

      const forged: Record<string, unknown> = { ...before[0] };
      if ("id" in forged && owner !== "id") forged.id = crypto.randomUUID();
      expect((await other.insert(forged as never)).error).not.toBeNull();
      expect(await rowsOf(table, owner)).toHaveLength(before.length);
    },
  );

  it.each(TABLES)("%s: sin sesión no hay ningún permiso", async (table) => {
    const anyone = loose(anonymousClient()).from(table);
    expect((await anyone.select("*")).error?.code).toBe("42501");
    expect((await anyone.delete().not("ctid", "is", null)).error).not.toBeNull();
  });

  it("rate_limits: un usuario no ve ni borra sus intentos", async () => {
    ok(await admin.rpc("take_attempt", { p_key: `t:${ana.id}`, p_limit: 1, p_minutes: 5 }));
    expect((await ana.client.from("rate_limits").select("*")).error?.code).toBe("42501");
    const removed = await ana.client.from("rate_limits").delete().eq("key", `t:${ana.id}`);
    expect(removed.error?.code).toBe("42501");
  });
});

describe("funciones", () => {
  it("sin sesión no se puede llamar ninguna", async () => {
    const functions = await listFunctions();
    expect(functions.length).toBeGreaterThan(20);
    const open: string[] = [];
    await Promise.all(
      functions.map(async ([name, params]) => {
        const args = Object.fromEntries(params.map((param) => [param, null]));
        const { error } = await anonymousClient().rpc(name as "pocket_balances", args as never);
        if (error?.code !== "42501") open.push(`${name}: ${error?.code ?? "respondió"}`);
      }),
    );
    expect(open).toEqual([]);
  });
});

describe("límite de intentos", () => {
  const take = (key: string, client = admin) =>
    client.rpc("take_attempt", { p_key: key, p_limit: 5, p_minutes: 15 });

  it("deja pasar cinco, también si llegan a la vez, y se abre al cumplirse el tiempo", async () => {
    const key = `t:${crypto.randomUUID()}`;
    const results = await Promise.all(Array.from({ length: 12 }, () => take(key)));
    expect(results.filter((result) => result.data === true)).toHaveLength(5);
    expect((await take(key)).data).toBe(false);

    await admin.from("rate_limits").update({ resets_at: "2026-01-01T00:00:00Z" }).eq("key", key);
    expect((await take(key)).data).toBe(true);
    await admin.from("rate_limits").delete().like("key", "t:%");
  });

  it("solo el servidor lo puede llamar", async () => {
    expect((await take("t:x", ana.client)).error?.code).toBe("42501");
  });
});

describe("lo que recibe el proveedor de IA", () => {
  it("son totales: ni correo, ni identificadores, ni descripciones de movimientos", async () => {
    const profile = ok(await admin.from("profiles").select("*").eq("id", ana.id).single());
    const user = toCurrentUser(ana.id, { ...profile, name: "Ana Apellido", onboarding_completed: true }); // prettier-ignore
    const { facts } = await getSummary(ana.client as unknown as Db, user);
    const sent = JSON.stringify(facts);
    expect(sent).toContain("Comida");
    for (const hidden of [ana.email, ana.id, "Apellido", "descripción secreta"]) {
      expect(sent).not.toContain(hidden);
    }
    expect(sent).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
    // Si se agrega un dato al resumen, hay que decidirlo aquí también.
    expect(Object.keys(facts).sort()).toEqual([
      "avisos",
      "gastosHormigaDeLaQuincena",
      "hoy",
      "metas",
      "nombre",
      "plata",
      "proximoPago",
      "quincena",
    ]);
  });
});

describe("recuperar la contraseña", () => {
  const redirectTo = "http://localhost:3001/recuperar/enlace";
  const follow = async (link: string) =>
    new URL((await fetch(link, { redirect: "manual" })).headers.get("location")!);

  it("el enlace sirve una vez, solo a quien lo pidió, y cierra las demás sesiones", async () => {
    const eva = await createTestUser("Eva");
    const asking = recoveryClient();
    expect((await asking.auth.resetPasswordForEmail(eva.email, { redirectTo })).error).toBeNull();
    const link = await lastEmailLink(eva.email);
    const landing = await follow(link);
    expect(landing.origin + landing.pathname).toBe(redirectTo);
    const code = landing.searchParams.get("code")!;

    expect((await recoveryClient().auth.exchangeCodeForSession(code)).error).not.toBeNull();
    expect((await asking.auth.exchangeCodeForSession(code)).error).toBeNull();
    expect((await follow(link)).searchParams.get("code")).toBeNull();

    // La sesión dice que se abrió con el enlace; la que se abrió con la contraseña, no.
    const claims = async (client: typeof asking) => (await client.auth.getClaims()).data?.claims;
    expect(isRecentRecovery(await claims(asking))).toBe(true);
    expect(isRecentRecovery(await claims(eva.client))).toBe(false);

    expect((await asking.auth.updateUser({ password: "otra-clave-456" })).error).toBeNull();
    await asking.auth.signOut({ scope: "others" });
    expect((await eva.client.auth.refreshSession()).error).not.toBeNull();
    expect((await asking.auth.refreshSession()).error).toBeNull();
  });

  it("contesta igual si el correo no existe, y no manda a sitios ajenos", async () => {
    const missing = await recoveryClient().auth.resetPasswordForEmail("nadie@prueba.example.com");
    expect(missing.error).toBeNull();
    const asking = recoveryClient();
    await asking.auth.resetPasswordForEmail(beto.email, {
      redirectTo: "https://evil.example.com/recuperar/enlace",
    });
    expect((await follow(await lastEmailLink(beto.email))).origin).toBe("http://localhost:3001");
  });
});

describe("borrar la cuenta", () => {
  it("se lleva todas las filas de todas las tablas, y no toca las de otros", async () => {
    const categories = (await rowsOf("categories", "user_id", beto.id)).length;
    expect((await admin.auth.admin.deleteUser(ana.id)).error).toBeNull();
    for (const [table, owner] of OWNED) {
      expect(await rowsOf(table, owner), table).toEqual([]);
    }
    expect(await rowsOf("categories", "user_id", beto.id)).toHaveLength(categories);
    const { error } = await anonymousClient().auth.signInWithPassword({
      email: ana.email,
      password: "clave-de-prueba-123",
    });
    expect(error?.code).toBe("invalid_credentials");
  });
});
