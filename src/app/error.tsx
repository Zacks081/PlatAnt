"use client";

import Link from "next/link";
import { useEffect } from "react";

import { AuthScreen } from "@/components/auth/auth-screen";
import { Button, buttonVariants } from "@/components/ui/button";

/**
 * Lo que se ve si una pantalla falla (la base no responde, se cayó la conexión). No muestra el
 * error técnico: en producción Next lo esconde y aquí no le sirve a la persona.
 */
export default function ErrorScreen({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <AuthScreen
      title="Algo no cargó"
      description="Puede ser la conexión o que el servidor está ocupado. Tus datos están a salvo: nada se borró ni se registró a medias."
    >
      <div className="flex flex-col gap-2">
        <Button size="lg" onClick={() => retry()}>
          Intentar de nuevo
        </Button>
        <Link href="/" className={buttonVariants({ variant: "outline", size: "lg" })}>
          Ir al inicio
        </Link>
      </div>
    </AuthScreen>
  );
}
