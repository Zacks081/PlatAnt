import type { Metadata } from "next";
import Link from "next/link";

import { AuthScreen, authLinkClass } from "@/components/auth/auth-screen";

export const metadata: Metadata = { title: "Revisa tu correo" };

export default function ResetSentPage() {
  return (
    <AuthScreen
      title="Revisa tu correo"
      footer={
        <Link href="/entrar" className={authLinkClass}>
          Volver a entrar
        </Link>
      }
    >
      <div className="flex flex-col gap-3 rounded-[24px] bg-card p-5 leading-normal">
        <p>
          Si ese correo tiene una cuenta, te enviamos un enlace para poner una contraseña nueva.
        </p>
        <p className="text-muted-foreground">
          Ábrelo en este mismo dispositivo y navegador. Sirve una sola vez y vence en una hora. Si
          no te llega en unos minutos, mira en la carpeta de spam.
        </p>
      </div>
    </AuthScreen>
  );
}
