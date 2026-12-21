import { Bell } from "lucide-react";

import { AlertsPanel } from "@/components/app/alerts-panel";
import { getAlerts } from "@/lib/alerts/data";
import { openApp } from "@/lib/movements/data";

/** Carga las alertas de hoy para la campana. Va en su propio Suspense: no frena la pantalla. */
export async function AlertsBell() {
  const { user, db } = await openApp();
  return <AlertsPanel alerts={await getAlerts(db, user)} />;
}

/** La campana mientras cargan las alertas. */
export function AlertsBellFallback() {
  return (
    <span
      aria-hidden="true"
      className="flex size-11 items-center justify-center text-muted-foreground"
    >
      <Bell className="size-[22px]" strokeWidth={1.8} />
    </span>
  );
}
