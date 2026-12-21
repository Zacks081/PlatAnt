import type { NextRequest } from "next/server";

import { updateSession } from "@/lib/supabase/proxy";

export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  // Todo menos los archivos estáticos, las imágenes, los íconos, el manifiesto, el service worker
  // y la tarea diaria de alertas (que se protege con su propio secreto).
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|icon.png|apple-icon.png|manifest.webmanifest|sw.js|api/alertas|icons/|marca/|.*\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
