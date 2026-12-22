import type { Metadata } from "next";
import Link from "next/link";

import { AuthScreen } from "@/components/auth/auth-screen";
import { buttonVariants } from "@/components/ui/button";

export const metadata: Metadata = { title: "No encontrado" };

/** Un enlace viejo, algo que ya se borró o una dirección mal escrita. */
export default function NotFound() {
  return (
    <AuthScreen
      title="Esta página no existe"
      description="Puede que se haya borrado o que el enlace no esté bien escrito."
    >
      <Link href="/" className={buttonVariants({ size: "lg" })}>
        Ir al inicio
      </Link>
    </AuthScreen>
  );
}
