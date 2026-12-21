"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { DAYS_BEFORE_OPTIONS, type AlertSettings } from "@/lib/alerts/alerts";
import { openApp } from "@/lib/movements/data";
import { createAdminClient } from "@/lib/supabase/admin";

const settingsSchema = z.object({
  daysBefore: z.literal(DAYS_BEFORE_OPTIONS),
  sameDay: z.boolean(),
  payday: z.boolean(),
  budgets: z.boolean(),
  cashReminder: z.boolean(),
});

const subscriptionSchema = z.object({
  endpoint: z.url({ protocol: /^https$/ }).max(1000),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
});

const failed = { ok: false } as const;
const done = { ok: true } as const;

export async function saveAlertSettings(settings: AlertSettings) {
  const { db } = await openApp();
  const parsed = settingsSchema.safeParse(settings);
  if (!parsed.success) return failed;
  const { daysBefore, sameDay, payday, budgets, cashReminder } = parsed.data;
  // Sin user_id: la base lo pone con la sesión y, si la fila ya existe, la actualiza.
  const { error } = await db.from("alert_settings").upsert({
    days_before: daysBefore,
    same_day: sameDay,
    payday,
    budgets,
    cash_reminder: cashReminder,
    updated_at: new Date().toISOString(),
  });
  if (error) return failed;
  revalidatePath("/", "layout");
  return done;
}

/** Guarda el celular o navegador que aceptó notificaciones. */
export async function savePushSubscription(subscription: unknown) {
  const { db } = await openApp();
  const parsed = subscriptionSchema.safeParse(subscription);
  if (!parsed.success) return failed;
  const { endpoint, keys } = parsed.data;
  // El mismo navegador pudo quedar suscrito antes (con esta u otra cuenta): esa fila ya no vale.
  await createAdminClient().from("push_subscriptions").delete().eq("endpoint", endpoint);
  const { error } = await db
    .from("push_subscriptions")
    .insert({ endpoint, p256dh: keys.p256dh, auth: keys.auth });
  return error ? failed : done;
}

export async function deletePushSubscription(endpoint: string) {
  const { db } = await openApp();
  const { error } = await db
    .from("push_subscriptions")
    .delete()
    .eq("endpoint", z.string().max(1000).parse(endpoint));
  return error ? failed : done;
}
