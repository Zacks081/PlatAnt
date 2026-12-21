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

describe("chat del asistente", () => {
  it("guarda la conversación y cuenta las preguntas del día", async () => {
    const saved = await ana.client.from("chat_messages").insert([
      { role: "user", body: "¿Cómo voy?", on_date: "2026-12-21" },
      { role: "assistant", body: "Vas bien.", on_date: "2026-12-21" },
      { role: "user", body: "¿Y ayer?", on_date: "2026-12-20" },
    ]);
    expect(saved.error).toBeNull();
    const { count } = await ana.client
      .from("chat_messages")
      .select("id", { count: "exact", head: true })
      .eq("role", "user")
      .eq("on_date", "2026-12-21");
    expect(count).toBe(1);
  });

  it("el contador no se puede bajar: no se borran ni se cambian mensajes", async () => {
    await ana.client.from("chat_messages").delete().eq("role", "user");
    await ana.client.from("chat_messages").update({ on_date: "2026-01-01" }).eq("role", "user");
    const { data } = await ana.client.from("chat_messages").select("on_date").eq("role", "user");
    expect(data?.map((row) => row.on_date).sort()).toEqual(["2026-12-20", "2026-12-21"]);
  });

  it("nadie ve el chat de otro, ni escribe en él", async () => {
    expect((await beto.client.from("chat_messages").select("id")).data).toEqual([]);
    const intrusion = await beto.client
      .from("chat_messages")
      .insert({ role: "user", body: "hola", on_date: "2026-12-21", user_id: ana.id } as never);
    expect(intrusion.error).not.toBeNull();
  });

  it("no acepta mensajes vacíos ni de otro tipo", async () => {
    const empty = await ana.client
      .from("chat_messages")
      .insert({ role: "user", body: "", on_date: "2026-12-21" });
    expect(empty.error).not.toBeNull();
    const system = await ana.client
      .from("chat_messages")
      .insert({ role: "system", body: "x", on_date: "2026-12-21" });
    expect(system.error).not.toBeNull();
  });
});
