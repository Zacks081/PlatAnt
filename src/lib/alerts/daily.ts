import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { appConfig } from "@/config/app";
import { PROFILE_COLUMNS, toCurrentUser } from "@/lib/auth/session";
import { getSupabasePublicEnv } from "@/lib/env";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/lib/supabase/database.types";

import { alertsToNotify, notificationText } from "./alerts";
import { getAlerts } from "./data";
import { sendPush, type PushSubscriptionRow } from "./push";

type Admin = ReturnType<typeof createAdminClient>;

/** Las claves viejas ya no se repiten (llevan la fecha), así que se borran pasado este tiempo. */
const KEEP_SENT_DAYS = 60;

/**
 * La tarea diaria: a cada usuario con el celular suscrito le manda una sola notificación con
 * las alertas que aún no le había avisado. Las cuentas se calculan con su propia sesión, para
 * que la seguridad por fila siga mandando: el cliente con la clave secreta solo busca a quién
 * avisar, manda y anota lo enviado.
 */
export async function sendDailyAlerts() {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("push_subscriptions")
    .select("id, user_id, endpoint, p256dh, auth");
  if (error) throw new Error(`No se pudieron leer las suscripciones: ${error.message}`);

  const byUser = new Map<string, PushSubscriptionRow[]>();
  for (const { user_id, ...subscription } of data) {
    byUser.set(user_id, [...(byUser.get(user_id) ?? []), subscription]);
  }

  let notified = 0;
  let failed = 0;
  for (const [userId, subscriptions] of byUser) {
    try {
      if (await notifyUser(admin, userId, subscriptions)) notified++;
    } catch (cause) {
      failed++;
      console.error("No se pudieron mandar las alertas de un usuario:", cause);
    }
  }

  const cutoff = new Date(Date.now() - KEEP_SENT_DAYS * 86_400_000).toISOString();
  await admin.from("sent_alerts").delete().lt("sent_at", cutoff);
  return { users: byUser.size, notified, failed };
}

async function notifyUser(admin: Admin, userId: string, subscriptions: PushSubscriptionRow[]) {
  const { data: account } = await admin.auth.admin.getUserById(userId);
  const email = account.user?.email;
  if (!email) return false;

  const db = await signInAs(admin, email);
  try {
    const { data: profile, error } = await db
      .from("profiles")
      .select(PROFILE_COLUMNS)
      .eq("id", userId)
      .single();
    if (error) throw new Error(error.message);
    if (!profile.onboarding_completed) return false;

    const alerts = await getAlerts(db, toCurrentUser(userId, profile));
    const keys = alerts.flatMap((alert) => alert.notifyKey ?? []);
    if (keys.length === 0) return false;
    const { data: sent, error: sentError } = await db
      .from("sent_alerts")
      .select("key")
      .in("key", keys);
    if (sentError) throw new Error(sentError.message);

    const fresh = alertsToNotify(alerts, new Set(sent.map((row) => row.key)));
    if (fresh.length === 0) return false;
    const delivered = await sendPush(subscriptions, {
      title: appConfig.name.full,
      body: notificationText(fresh),
      url: "/",
    });
    if (delivered === 0) return false;

    const { error: logError } = await admin
      .from("sent_alerts")
      .insert(fresh.map((alert) => ({ user_id: userId, key: alert.notifyKey })));
    if (logError) throw new Error(logError.message);
    return true;
  } finally {
    // Solo cierra esta sesión; las del celular y el computador del usuario siguen abiertas.
    await db.auth.signOut({ scope: "local" });
  }
}

/**
 * Abre una sesión del usuario en el servidor sin mandarle correo: el enlace mágico se genera y
 * se canjea aquí mismo.
 */
async function signInAs(admin: Admin, email: string): Promise<SupabaseClient<Database>> {
  const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email });
  if (error) throw new Error(error.message);
  const { url, publishableKey } = getSupabasePublicEnv();
  const db = createClient<Database>(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error: otpError } = await db.auth.verifyOtp({
    token_hash: data.properties.hashed_token,
    type: "magiclink",
  });
  if (otpError) throw new Error(otpError.message);
  return db;
}
