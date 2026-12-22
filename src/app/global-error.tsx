"use client";

import "./globals.css";

/**
 * Si falla hasta el marco de la app. Reemplaza al layout raíz, así que trae su propio
 * <html> y los estilos; las letras de la app no cargan aquí.
 */
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="es" className="dark h-full">
      <body className="flex min-h-full flex-col">
        <title>Algo no cargó</title>
        <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-5 px-4 pt-14">
          <h1 className="text-[32px] leading-[1.1] font-bold">Algo no cargó</h1>
          <p className="text-muted-foreground">
            Puede ser la conexión. Tus datos están a salvo: nada se borró ni se registró a medias.
          </p>
          <button
            type="button"
            onClick={() => retry()}
            className="h-14 rounded-full bg-primary font-semibold text-primary-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            Intentar de nuevo
          </button>
        </main>
      </body>
    </html>
  );
}
