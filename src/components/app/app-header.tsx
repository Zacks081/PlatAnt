import Link from "next/link";
import { Suspense, type ReactNode } from "react";

import { AlertsBell, AlertsBellFallback } from "@/components/app/alerts-bell";
import { Wordmark } from "@/components/wordmark";
import { SETTINGS_PATH } from "@/lib/onboarding/steps";

/**
 * El encabezado de las secciones de la barra de abajo: el nombre de la app, la campana de
 * alertas y la inicial del usuario, que lleva a perfil y ajustes. El título de la sección solo
 * lo leen los lectores de pantalla; a la vista lo marca la barra de abajo. `action` va a la izquierda de la campana
 * (por ejemplo, «Nueva deuda»).
 */
export function AppHeader({
  name,
  title,
  action,
}: {
  name: string;
  title: string;
  action?: ReactNode;
}) {
  return (
    <header className="flex items-center justify-between pb-1 pl-2">
      <h1 className="sr-only">{title}</h1>
      <Wordmark className="text-[21px]" />
      <div className="flex items-center gap-0.5">
        {action && <div className="mr-1">{action}</div>}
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
  );
}
