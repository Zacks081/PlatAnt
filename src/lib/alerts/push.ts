import "server-only";

import { sendNotification, setVapidDetails } from "web-push";

import { createAdminClient } from "@/lib/supabase/admin";

export type PushSubscriptionRow = { id: string; endpoint: string; p256dh: string; auth: string };
export type PushMessage = { title: string; body: string; url: string };

function configure() {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) throw new Error("Faltan las claves VAPID en .env.local.");
  // El «subject» lo ven los servicios de notificaciones para contactar al dueño de la app.
  setVapidDetails("https://github.com/Zacks081/PlatAnt", publicKey, privateKey);
}

/**
 * Manda la notificación a cada dispositivo. Los que el navegador dio de baja (404 o 410) se
 * borran. Devuelve a cuántos llegó.
 */
export async function sendPush(
  subscriptions: readonly PushSubscriptionRow[],
  message: PushMessage,
) {
  configure();
  let delivered = 0;
  const gone: string[] = [];
  await Promise.all(
    subscriptions.map(async (subscription) => {
      try {
        await sendNotification(
          {
            endpoint: subscription.endpoint,
            keys: { p256dh: subscription.p256dh, auth: subscription.auth },
          },
          JSON.stringify(message),
          { TTL: 60 * 60 * 12 },
        );
        delivered++;
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) gone.push(subscription.id);
        else console.error("No se pudo mandar una notificación:", status ?? error);
      }
    }),
  );
  if (gone.length) await createAdminClient().from("push_subscriptions").delete().in("id", gone);
  return delivered;
}
