import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestUser, deleteTestUsers } from "./local-supabase";

type TestUser = Awaited<ReturnType<typeof createTestUser>>;

let ana: TestUser;
let beto: TestUser;

beforeAll(async () => {
  ana = await createTestUser("Ana");
  beto = await createTestUser("Beto");
});

afterAll(deleteTestUsers);

describe("consejos del asistente", () => {
  it("uno solo por día: el segundo intento del mismo día no entra", async () => {
    const first = await ana.client
      .from("ai_insights")
      .insert({ on_date: "2026-12-21", kind: "first" })
      .select("status")
      .single();
    expect(first.data?.status).toBe("pending");
    const again = await ana.client
      .from("ai_insights")
      .insert({ on_date: "2026-12-21", kind: "daily" });
    expect(again.error?.code).toBe("23505");
  });

  it("listo exige texto, y el dueño lo guarda", async () => {
    const empty = await ana.client
      .from("ai_insights")
      .update({ status: "ready" })
      .eq("on_date", "2026-12-21");
    expect(empty.error).not.toBeNull();
    const done = await ana.client
      .from("ai_insights")
      .update({ status: "ready", body: "Vas bien.", model: "gemini-4-hydrogen" })
      .eq("on_date", "2026-12-21")
      .select("body");
    expect(done.data).toEqual([{ body: "Vas bien." }]);
  });

  it("nadie ve ni cambia los de otro", async () => {
    expect((await beto.client.from("ai_insights").select("id")).data).toEqual([]);
    const changed = await beto.client
      .from("ai_insights")
      .update({ body: "Hackeado" })
      .eq("on_date", "2026-12-21")
      .select("id");
    expect(changed.data).toEqual([]);
    const intrusion = await beto.client
      .from("ai_insights")
      .insert({ on_date: "2026-12-22", kind: "daily", user_id: ana.id } as never);
    expect(intrusion.error).not.toBeNull();
  });
});
