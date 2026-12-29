import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { admin, anonymousClient, createTestUser, deleteTestUsers } from "./local-supabase";

type TestUser = Awaited<ReturnType<typeof createTestUser>>;

let ana: TestUser;
let beto: TestUser;

const subscription = (name: string) => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${name}-${crypto.randomUUID()}`,
  p256dh: "clave-publica",
  auth: "secreto",
});

beforeAll(async () => {
  ana = await createTestUser("Ana");
  beto = await createTestUser("Beto");
});

afterAll(deleteTestUsers);

describe("preferencias de alertas", () => {
  it("se crean y se cambian con la sesión, sin decir de quién son", async () => {
    const first = await ana.client.from("alert_settings").upsert({ days_before: 5 });
    expect(first.error).toBeNull();
    const second = await ana.client
      .from("alert_settings")
      .upsert({ days_before: 7, cash_reminder: true });
    expect(second.error).toBeNull();
    const { data } = await ana.client.from("alert_settings").select("*").single();
    expect(data).toMatchObject({
      user_id: ana.id,
      days_before: 7,
      same_day: true,
      cash_reminder: true,
    });
  });

  it("solo acepta 1, 3, 5 o 7 días", async () => {
    const result = await beto.client.from("alert_settings").upsert({ days_before: 2 });
    expect(result.error).not.toBeNull();
  });

  it("nadie ve ni toca las de otro", async () => {
    expect((await beto.client.from("alert_settings").select("user_id")).data).toEqual([]);
    const intrusion = await beto.client
      .from("alert_settings")
      .insert({ user_id: ana.id, days_before: 1 });
    expect(intrusion.error).not.toBeNull();
  });
});

describe("suscripciones al celular", () => {
  it("cada quien ve y borra solo las suyas", async () => {
    const mine = subscription("ana");
    expect((await ana.client.from("push_subscriptions").insert(mine)).error).toBeNull();
    expect((await beto.client.from("push_subscriptions").select("id")).data).toEqual([]);

    await beto.client.from("push_subscriptions").delete().eq("endpoint", mine.endpoint);
    const left = await admin.from("push_subscriptions").select("id").eq("endpoint", mine.endpoint);
    expect(left.data).toHaveLength(1);

    await ana.client.from("push_subscriptions").delete().eq("endpoint", mine.endpoint);
    const gone = await admin.from("push_subscriptions").select("id").eq("endpoint", mine.endpoint);
    expect(gone.data).toEqual([]);
  });

  it("solo direcciones de los servicios de los navegadores", async () => {
    for (const endpoint of [
      "https://interno.example.com/x",
      "https://169.254.169.254/latest/",
      "https://fcm.googleapis.com.example.com/x",
      "https://fcm.googleapis.com@example.com/x",
    ]) {
      const result = await ana.client
        .from("push_subscriptions")
        .insert({ ...subscription("ana"), endpoint });
      expect(result.error?.code, endpoint).toBe("23514");
    }
  });

  it("solo direcciones https, y sin sesión no se puede", async () => {
    const insecure = { ...subscription("ana"), endpoint: "http://fcm.googleapis.com/x" };
    expect((await ana.client.from("push_subscriptions").insert(insecure)).error).not.toBeNull();
    const anonymous = await anonymousClient().from("push_subscriptions").insert(subscription("x"));
    expect(anonymous.error).not.toBeNull();
  });
});

describe("alertas enviadas", () => {
  it("el usuario las lee pero no las escribe, y la misma no se anota dos veces", async () => {
    expect(
      (await ana.client.from("sent_alerts").insert({ user_id: ana.id, key: "x" })).error,
    ).not.toBeNull();

    const row = { user_id: ana.id, key: "before:arriendo:2026-12-24" };
    expect((await admin.from("sent_alerts").insert(row)).error).toBeNull();
    expect((await admin.from("sent_alerts").insert(row)).error?.code).toBe("23505");

    expect((await ana.client.from("sent_alerts").select("key")).data).toEqual([{ key: row.key }]);
    expect((await beto.client.from("sent_alerts").select("key")).data).toEqual([]);
  });
});

describe("sesión de la tarea diaria", () => {
  it("el enlace mágico abre la sesión del usuario sin correo y solo ve lo suyo", async () => {
    const { data, error } = await admin.auth.admin.generateLink({
      type: "magiclink",
      email: ana.email,
    });
    expect(error).toBeNull();
    const db = anonymousClient();
    const verified = await db.auth.verifyOtp({
      token_hash: data.properties!.hashed_token,
      type: "magiclink",
    });
    expect(verified.error).toBeNull();
    const { data: profiles } = await db.from("profiles").select("id");
    expect(profiles).toEqual([{ id: ana.id }]);

    await db.auth.signOut({ scope: "local" });
    // La sesión propia de Ana sigue abierta.
    expect((await ana.client.from("profiles").select("id")).data).toEqual([{ id: ana.id }]);
  });
});
