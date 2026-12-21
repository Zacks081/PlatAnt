import { ChevronRight, MessageSquare } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { getTodayInsight } from "@/lib/assistant/insights";
import { ASSISTANT_PATH } from "@/lib/assistant/paths";
import { openApp } from "@/lib/movements/data";

import { Formatted } from "./formatted";

const TITLES = { first: "Tu primer análisis", daily: "Tu consejo de hoy" } as const;

function Card({ title, more, children }: { title: string; more?: boolean; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2 rounded-[28px] bg-card px-5 py-[18px]">
      <h2 className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
        <MessageSquare aria-hidden="true" className="size-4" />
        {title}
        {more && <ChevronRight aria-hidden="true" className="ml-auto size-[18px]" />}
      </h2>
      {children}
    </section>
  );
}

/**
 * El consejo de hoy en Inicio. La primera visita del día lo pide a Gemini (tarda unos segundos);
 * las demás lo leen guardado. Si Gemini no responde, la tarjeta no aparece.
 */
export async function InsightCard() {
  const { user, db } = await openApp();
  const insight = await getTodayInsight(db, user);
  if (!insight) return null;
  // Toda la tarjeta lleva al Asistente, para preguntarle más.
  return (
    <Link
      href={ASSISTANT_PATH}
      className="rounded-[28px] outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&>section]:active:bg-secondary"
    >
      <Card title={TITLES[insight.kind]} more>
        <p className="m-0">
          <Formatted text={insight.body} />
        </p>
      </Card>
    </Link>
  );
}

export function InsightCardFallback() {
  return (
    <div aria-busy="true" aria-label="Preparando tu consejo de hoy">
      <Card title={TITLES.daily}>
        <span className="flex flex-col gap-2.5 pt-0.5">
          <span className="h-3 w-full rounded-md bg-secondary" />
          <span className="h-3 w-[92%] rounded-md bg-secondary" />
          <span className="h-3 w-3/5 rounded-md bg-secondary" />
        </span>
      </Card>
    </div>
  );
}
