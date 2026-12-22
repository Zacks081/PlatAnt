import type { Metadata } from "next";
import { Suspense } from "react";

import { SectionScreen, SectionScreenFallback } from "@/components/app/app-header";
import { ChatBox } from "@/components/assistant/chat-box";
import { Formatted } from "@/components/assistant/formatted";
import { CHAT_DAILY_LIMIT, getChatHistory, questionsLeft } from "@/lib/assistant/chat";
import { getTodayInsight } from "@/lib/assistant/insights";
import { longDate } from "@/lib/assistant/summary";
import { todayInTimeZone } from "@/lib/dates";
import { openApp } from "@/lib/movements/data";

export const metadata: Metadata = { title: "Asistente" };

/** Asistente: el resumen de hoy como primer mensaje y el chat debajo. */
export default function AssistantPage() {
  return (
    <Suspense fallback={<SectionScreenFallback />}>
      <Assistant />
    </Suspense>
  );
}

async function Assistant() {
  const { user, db } = await openApp();
  const [history, left] = await Promise.all([getChatHistory(db), questionsLeft(db, user)]);
  return (
    <SectionScreen name={user.name} title="Asistente">
      <Suspense fallback={<SummaryBubbleFallback />}>
        <SummaryBubble />
      </Suspense>
      <ChatBox initial={history} left={left} limit={CHAT_DAILY_LIMIT} />
    </SectionScreen>
  );
}

const bubble = "max-w-[92%] self-start rounded-[24px] rounded-bl-md bg-card px-5 py-4";

async function SummaryBubble() {
  const { user, db } = await openApp();
  const insight = await getTodayInsight(db, user);
  // Sin resumen (la IA no respondió), la pantalla no queda en blanco: el chat sigue abierto.
  if (!insight)
    return (
      <div className={bubble}>
        <p>
          Hoy no alcancé a preparar tu resumen. Pregúntame lo que quieras abajo, o vuelve en un rato
          y lo intento de nuevo.
        </p>
      </div>
    );
  return (
    <div className={bubble}>
      <p className="mb-1.5 text-[13px] text-muted-foreground">
        Tu resumen de hoy, {longDate(todayInTimeZone(user.timeZone))}
      </p>
      <p>
        <Formatted text={insight.body} />
      </p>
    </div>
  );
}

function SummaryBubbleFallback() {
  return (
    <div className={`${bubble} flex w-full flex-col gap-2.5`} aria-busy="true">
      <span className="text-[13px] text-muted-foreground">Preparando tu resumen de hoy…</span>
      <span className="h-3 w-full rounded-md bg-secondary" />
      <span className="h-3 w-3/4 rounded-md bg-secondary" />
    </div>
  );
}
