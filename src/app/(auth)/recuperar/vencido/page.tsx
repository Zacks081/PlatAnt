import type { Metadata } from "next";
import Link from "next/link";

import { AuthScreen } from "@/components/auth/auth-screen";
import { buttonVariants } from "@/components/ui/button";

export const metadata: Metadata = { title: "El enlace no sirve" };

export default function ResetExpiredPage() {
  return (
    <AuthScreen title="Ese enlace ya no sirve">
      <p className="rounded-[24px] bg-card p-5 leading-normal">
        Puede que haya vencido, que ya lo hayas usado o que lo hayas pedido desde otro dispositivo o
        navegador. Pide uno nuevo y ábrelo aquí mismo.
      </p>
      <Link href="/recuperar" className={buttonVariants({ size: "lg", className: "w-full" })}>
        Pedir otro enlace
      </Link>
    </AuthScreen>
  );
}
