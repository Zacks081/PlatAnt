import { sendDailyAlerts } from "@/lib/alerts/daily";

/**
 * Tarea diaria de alertas. La llama Vercel a las 10 a. m. de Bogotá (ver vercel.json) con el
 * secreto CRON_SECRET; sin él no hace nada.
 * shortcut: la hora es la misma para todos (10 a. m. de Bogotá); con usuarios en otras zonas
 * horarias, correrla cada hora y avisar a quien tenga las 10 a. m. en ese momento.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("No autorizado", { status: 401 });
  }
  return Response.json(await sendDailyAlerts());
}
