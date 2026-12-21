import Link from "next/link";

import { Wordmark } from "@/components/wordmark";
import { SETTINGS_PATH } from "@/lib/onboarding/steps";

/**
 * El encabezado de las secciones de la barra de abajo: el nombre de la app y la inicial del
 * usuario, que lleva a perfil y ajustes. El título de la sección solo lo leen los lectores de
 * pantalla; a la vista lo marca la barra de abajo.
 */
export function AppHeader({ name, title }: { name: string; title: string }) {
  return (
    <header className="flex items-center justify-between pb-1 pl-2">
      <h1 className="sr-only">{title}</h1>
      <Wordmark className="text-[21px]" />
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
    </header>
  );
}
