import "server-only";

import { takeAttempt } from "@/lib/auth/rate-limit";
import type { CurrentUser } from "@/lib/auth/session";
import { formatIsoDate, todayInTimeZone } from "@/lib/dates";
import { formatMoney } from "@/lib/money";
import type { Db } from "@/lib/movements/data";
import { getRecentPeriods } from "@/lib/pay-periods/data";
import { getPeriodReport } from "@/lib/reports/data";

import { AssistantError, converse, type Content, type Tool } from "./gemini";
import { getSummary } from "./insights";
import { chatPrompt, SYSTEM_PROMPT } from "./prompts";
import { antFacts, unknownAmounts } from "./summary";
import {
  amountsIn,
  closingBalancesSummary,
  closingSummary,
  questionAmounts,
  simulatePurchase,
} from "./tools";

/** Preguntas al chat por usuario y por día. */
export const CHAT_DAILY_LIMIT = 20;
/** Mensajes anteriores que se le pasan a la IA para que siga la conversación. */
const CONTEXT_MESSAGES = 12;
export const MAX_QUESTION_LENGTH = 500;

export type ChatMessage = { id: string; role: "user" | "assistant"; body: string };

export const CHAT_ERRORS = {
  limit: `Ya hiciste las ${CHAT_DAILY_LIMIT} preguntas de hoy. Puedes volver a preguntar mañana, desde las 12 de la noche.`,
  busy: "El asistente tiene mucha demanda en este momento. Intenta de nuevo en unos minutos.",
  unavailable:
    "El asistente no está disponible ahora. Tus cifras siguen en Inicio; intenta de nuevo en un rato.",
} as const;

export async function getChatHistory(db: Db, limit = 40): Promise<ChatMessage[]> {
  const { data, error } = await db
    .from("chat_messages")
    .select("id, role, body")
    .order("created_at", { ascending: false })
    // Pregunta y respuesta se guardan juntas, con la misma hora: la respuesta va después.
    .order("role", { ascending: true })
    .limit(limit);
  if (error) throw new Error(`No se pudo cargar el chat: ${error.message}`);
  return (data as ChatMessage[]).reverse();
}

/** Cuántas preguntas le quedan hoy al usuario. */
export async function questionsLeft(db: Db, user: CurrentUser) {
  const { count, error } = await db
    .from("chat_messages")
    .select("id", { count: "exact", head: true })
    .eq("role", "user")
    .eq("on_date", formatIsoDate(todayInTimeZone(user.timeZone)));
  if (error) throw new Error(`No se pudo contar el uso: ${error.message}`);
  return Math.max(0, CHAT_DAILY_LIMIT - (count ?? 0));
}

/**
 * Responde una pregunta con los datos reales del usuario. Las cifras salen del resumen o de las
 * cuentas que la IA le pide a la app; si menciona otra, se descarta. Nada se registra ni se
 * cambia: solo se guarda la conversación.
 */
export async function askAssistant(
  db: Db,
  user: CurrentUser,
  question: string,
): Promise<{ reply: string } | { error: keyof typeof CHAT_ERRORS }> {
  if ((await questionsLeft(db, user)) === 0) return { error: "limit" };
  // El límite de arriba cuenta las respuestas guardadas. Este cuenta los intentos, también los que
  // fallan o llegan a la vez, para que nadie gaste sin fin la cuota de Gemini.
  if (!(await takeAttempt(`chat:${user.id}`, CHAT_DAILY_LIMIT * 2, 24 * 60))) {
    return { error: "limit" };
  }

  const [{ facts, amounts, spending }, history] = await Promise.all([
    getSummary(db, user),
    getChatHistory(db, CONTEXT_MESSAGES),
  ]);
  const money = (amount: number) => formatMoney(amount, { currency: user.currency });
  const allowed = new Set([...amounts, ...questionAmounts(question, money)]);
  const allow = <T>(result: T) => {
    amountsIn(result).forEach((amount) => allowed.add(amount));
    return result;
  };

  const tools: Tool[] = [
    {
      name: "simular_compra",
      description:
        "Calcula qué pasaría con lo libre de la quincena, lo libre por día y el presupuesto de una categoría si hoy hiciera una compra pagada desde la cuenta o en efectivo. No registra nada.",
      parameters: {
        type: "object",
        properties: {
          monto: { type: "integer", description: "Valor de la compra en pesos, sin decimales." },
          categoria: {
            type: "string",
            description: "Nombre exacto de una de sus categorías, si la compra encaja en una.",
          },
        },
        required: ["monto"],
      },
      run: async ({ monto, categoria }) => {
        const amount = Number(monto);
        if (!Number.isInteger(amount) || amount <= 0) return { error: "El monto no es válido." };
        if (!spending) return { error: "No hay una quincena abierta: primero registra tu pago." };
        return allow(
          simulatePurchase(
            spending,
            amount,
            typeof categoria === "string" && categoria ? categoria : null,
            money,
          ),
        );
      },
    },
    {
      name: "consultar_quincena_anterior",
      description:
        "Devuelve el cierre de una quincena pasada: lo recibido, lo que quedó libre o faltó, el gasto frente al presupuesto de cada categoría, cómo terminaron la cuenta, el efectivo, los bolsillos y las metas, y sus gastos hormiga.",
      parameters: {
        type: "object",
        properties: {
          cuantasAtras: {
            type: "integer",
            description: "1 es la quincena anterior a la actual, 2 la de antes, y así hasta 6.",
          },
        },
        required: ["cuantasAtras"],
      },
      run: async ({ cuantasAtras }) => {
        const back = Math.min(6, Math.max(1, Math.trunc(Number(cuantasAtras) || 1)));
        const period = (await getRecentPeriods(db, back + 1))[back];
        if (!period) return { error: "No hay quincenas registradas tan atrás." };
        // El mismo informe de la pantalla Informes, para que las cifras coincidan.
        const report = await getPeriodReport(db, user, period.id);
        if (!report) return { error: "No se encontró esa quincena." };
        return allow({
          ...closingSummary(report.spending, money),
          comoTerminaste: report.closing && closingBalancesSummary(report.closing, money),
          gastosHormiga: antFacts(report.ants, money),
        });
      },
    },
  ];

  const contents: Content[] = [
    ...history.map((message) => ({
      role: message.role === "user" ? ("user" as const) : ("model" as const),
      parts: [{ text: message.body }],
    })),
    { role: "user", parts: [{ text: question }] },
  ];

  let reply: string | null = null;
  try {
    for (let attempt = 0; attempt < 2 && reply === null; attempt++) {
      const text = await converse(`${SYSTEM_PROMPT}\n\n${chatPrompt(facts)}`, contents, tools);
      if (unknownAmounts(text, allowed).length === 0) reply = text;
    }
  } catch (cause) {
    if (cause instanceof AssistantError && cause.reason === "limit") return { error: "busy" };
    if (!(cause instanceof AssistantError)) console.error("Falló el chat del asistente:", cause);
    return { error: "unavailable" };
  }
  if (reply === null) return { error: "unavailable" };

  const onDate = formatIsoDate(todayInTimeZone(user.timeZone));
  const { error } = await db.from("chat_messages").insert([
    { role: "user", body: question, on_date: onDate },
    { role: "assistant", body: reply.slice(0, 4000), on_date: onDate },
  ]);
  if (error) return { error: "unavailable" };
  return { reply };
}
