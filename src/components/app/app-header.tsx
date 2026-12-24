import { Bot } from "lucide-react";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";

import { AlertsBell, AlertsBellFallback } from "@/components/app/alerts-bell";
import { Screen } from "@/components/onboarding/screen";
import { Wordmark } from "@/components/wordmark";
import { ASSISTANT_PATH } from "@/lib/assistant/paths";
import { SETTINGS_PATH } from "@/lib/onboarding/steps";
import { cn } from "@/lib/utils";

// Mismo marco para todas las secciones de la barra de abajo: así el encabezado, la letra y
// las separaciones no cambian de una sección a otra.
const sectionClass = "flex flex-col gap-3 text-[15px] leading-[1.35]";

/**
 * Pantalla de una sección de la barra de abajo (Inicio, Bolsillos, Informes…): el encabezado
 * con el nombre de la app, el asistente, la campana y la inicial del usuario, y debajo el contenido.
 * El título de la sección solo lo leen los lectores de pantalla; a la vista lo marca la barra
 * de abajo.
 */
export function SectionScreen({
  name,
  title,
  children,
}: {
  name: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <Screen>
      <div className={sectionClass}>
        <header className="flex items-center justify-between pb-1 pl-2">
          <h1 className="sr-only">{title}</h1>
          <Wordmark className="text-[21px]" />
          <div className="flex items-center gap-0.5">
            <Link
              href={ASSISTANT_PATH}
              aria-label="Asistente"
              aria-current={title === "Asistente" ? "page" : undefined}
              className={cn(
                "flex size-11 items-center justify-center rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                title === "Asistente" ? "text-libre" : "text-muted-foreground",
              )}
            >
              <Bot aria-hidden="true" className="size-[22px]" strokeWidth={1.8} />
            </Link>
            <Suspense fallback={<AlertsBellFallback />}>
              <AlertsBell />
            </Suspense>
            <Link
              href={SETTINGS_PATH}
              aria-label="Perfil y ajustes"
              className="flex size-11 items-center justify-center rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span
                aria-hidden="true"
                className="flex size-9 items-center justify-center rounded-full bg-secondary text-sm font-semibold"
              >
                {name.charAt(0).toUpperCase()}
              </span>
            </Link>
          </div>
        </header>
        {children}
      </div>
    </Screen>
  );
}

/** Lo que se ve mientras carga una sección: el mismo encabezado, para que nada salte. */
export function SectionScreenFallback() {
  return (
    <Screen>
      <div role="status" className={sectionClass}>
        <span className="sr-only">Cargando</span>
        <div aria-hidden="true" className="flex items-center justify-between pb-1 pl-2">
          <Wordmark className="text-[21px]" />
          <div className="flex items-center gap-0.5">
            <span className="flex size-11 items-center justify-center text-muted-foreground">
              <Bot className="size-[22px]" strokeWidth={1.8} />
            </span>
            <AlertsBellFallback />
            <span className="flex size-11 items-center justify-center">
              <span className="size-9 rounded-full bg-secondary" />
            </span>
          </div>
        </div>
        <div aria-hidden="true" className="h-44 rounded-[28px] bg-card" />
      </div>
    </Screen>
  );
}
