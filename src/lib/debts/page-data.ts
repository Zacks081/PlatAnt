import "server-only";

import { notFound } from "next/navigation";
import { z } from "zod";

import { openApp } from "@/lib/movements/data";

import { getDebtsData } from "./data";

/** Abre la app y carga una deuda por su id; 404 si no existe o es de otra persona. */
export async function openDebt(params: Promise<{ id: string }>) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const { user, db } = await openApp();
  const [debt] = await getDebtsData(db, user.timeZone, id);
  if (!debt) notFound();
  return { user, db, debt };
}
