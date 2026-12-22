import "server-only";

import { getAlerts } from "@/lib/alerts/data";
import type { CurrentUser } from "@/lib/auth/session";
import { getCardData } from "@/lib/credit-card/data";
import { formatIsoDate, todayInTimeZone } from "@/lib/dates";
import { getDebtsData } from "@/lib/debts/data";
import { getGoalsData } from "@/lib/goals/data";
import { goalStatus } from "@/lib/goals/schedule";
import { getReconciliationBalance, type Db } from "@/lib/movements/data";
import { getPayOverview } from "@/lib/pay-periods/data";
import { getPeriodSpending } from "@/lib/pay-periods/spending-data";
import { getCurrentAnts } from "@/lib/reports/data";

import { AssistantError, generateText, geminiModel } from "./gemini";
import { dailyPrompt, firstAnalysisPrompt, SYSTEM_PROMPT } from "./prompts";
import { buildSummary, insightAction, unknownAmounts, type InsightRow } from "./summary";

export type Insight = { kind: "first" | "daily"; body: string };

/**
 * El resumen de las finanzas del usuario, con las mismas cuentas de Inicio, y las cifras de la
 * quincena para las cuentas del chat.
 */
export async function getSummary(db: Db, user: CurrentUser) {
  const [account, cash, pay, card, debts, goals, alerts] = await Promise.all([
    getReconciliationBalance(db, "account"),
    getReconciliationBalance(db, "cash"),
    getPayOverview(db, user),
    getCardData(db, user.timeZone),
    getDebtsData(db, user.timeZone),
    getGoalsData(db, user.timeZone),
    getAlerts(db, user),
  ]);
  const [spending, ants] = pay.period
    ? await Promise.all([
        getPeriodSpending(db, user, pay.period.id, formatIsoDate(pay.today), card, debts, goals),
        getCurrentAnts(db, user, pay.period.started_on),
      ])
    : [null, null];
  const summary = buildSummary({
    today: pay.today,
    currency: user.currency,
    name: user.name,
    balances: { account, cash },
    nextPay: { date: pay.next.date, days: pay.next.days },
    period: spending,
    goals: goals.map((goal) => ({
      name: goal.name,
      target: goal.target,
      saved: goal.saved,
      reserve: goalStatus(goal, pay.today, user.payDays, spending?.range ?? null).reserve,
    })),
    alerts,
    ants,
  });
  return { ...summary, spending, today: pay.today };
}

/** Pide el texto y lo descarta si menciona una cifra que no está en el resumen. */
async function writeInsight(db: Db, user: CurrentUser, kind: Insight["kind"]) {
  const { facts, amounts } = await getSummary(db, user);
  const prompt = kind === "first" ? firstAnalysisPrompt(facts) : dailyPrompt(facts);
  for (let attempt = 0; attempt < 2; attempt++) {
    const text = await generateText(SYSTEM_PROMPT, prompt);
    if (unknownAmounts(text, amounts).length === 0) return text;
  }
  throw new AssistantError("unavailable");
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Otra visita lo está pidiendo: se espera a que termine (Gemini puede tardar varios segundos). */
async function waitForReady(db: Db, today: string): Promise<Insight | null> {
  for (let wait = 0; wait < 90; wait++) {
    await sleep(1000);
    const { data } = await db
      .from("ai_insights")
      .select("kind, status, body")
      .eq("on_date", today)
      .maybeSingle();
    if (data?.status === "ready") return { kind: data.kind as Insight["kind"], body: data.body! };
    if (data?.status !== "pending") return null;
  }
  return null;
}

/**
 * El consejo de hoy (o el primer análisis, si es el primero). Se pide a Gemini una sola vez por
 * día: la fila de la fecha funciona como turno, así que dos visitas a la vez no lo piden dos
 * veces. Si Gemini falla, devuelve null y Inicio sigue sin la tarjeta.
 */
export async function getTodayInsight(db: Db, user: CurrentUser): Promise<Insight | null> {
  const today = formatIsoDate(todayInTimeZone(user.timeZone));
  const { data: rows, error } = await db
    .from("ai_insights")
    .select("on_date, kind, status, body, updated_at")
    .order("on_date", { ascending: false })
    .limit(1);
  if (error) return null;
  const latest = rows[0];
  const row = latest?.on_date === today ? latest : null;

  const action = insightAction(row as InsightRow | null, new Date());
  if (action === "wait") return waitForReady(db, today);
  if (action === "show") return { kind: row!.kind as Insight["kind"], body: row!.body! };
  if (action !== "create" && action !== "retry") return null;

  // Tomar el turno: crear la fila, o volver a ponerla en espera si nadie la cambió entretanto.
  const kind: Insight["kind"] = row ? (row.kind as Insight["kind"]) : latest ? "daily" : "first";
  const claim =
    action === "create"
      ? await db.from("ai_insights").insert({ on_date: today, kind }).select("on_date")
      : await db
          .from("ai_insights")
          .update({ status: "pending", updated_at: new Date().toISOString() })
          .eq("on_date", today)
          .eq("updated_at", row!.updated_at)
          .select("on_date");
  // Otra visita tomó el turno un instante antes: se espera su resultado.
  if (claim.error || claim.data.length === 0) return waitForReady(db, today);

  const finish = (fields: { status: "ready" | "failed"; body?: string; model?: string }) =>
    db
      .from("ai_insights")
      .update({ ...fields, updated_at: new Date().toISOString() })
      .eq("on_date", today);
  try {
    const body = await writeInsight(db, user, kind);
    await finish({ status: "ready", body, model: geminiModel() });
    return { kind, body };
  } catch (cause) {
    if (!(cause instanceof AssistantError)) console.error("Falló el consejo del día:", cause);
    await finish({ status: "failed" });
    return null;
  }
}
