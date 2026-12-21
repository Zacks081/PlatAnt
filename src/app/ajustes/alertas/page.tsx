import type { Metadata } from "next";
import { Suspense } from "react";

import { AlertSettingsForm } from "@/components/alerts/alert-settings-form";
import { BackLink, Screen, ScreenFallback } from "@/components/onboarding/screen";
import { getAlertSettings } from "@/lib/alerts/data";
import { openApp } from "@/lib/movements/data";
import { SETTINGS_PATH } from "@/lib/onboarding/steps";

export const metadata: Metadata = { title: "Ajustes de alertas" };

export default function AlertSettingsPage() {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <AlertSettingsScreen />
    </Suspense>
  );
}

async function AlertSettingsScreen() {
  const { db } = await openApp();
  const settings = await getAlertSettings(db);
  return (
    <Screen>
      <header className="flex min-h-11 items-center gap-3">
        <BackLink href={SETTINGS_PATH} label="Volver a Ajustes" />
        <h1 className="font-display text-[28px] font-bold tracking-[-0.02em]">
          Ajustes de alertas
        </h1>
      </header>
      <AlertSettingsForm
        initial={settings}
        vapidKey={process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? ""}
      />
    </Screen>
  );
}
