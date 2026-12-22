import type { Metadata } from "next";
import { Suspense } from "react";

import { AlertSettingsForm } from "@/components/alerts/alert-settings-form";
import { PageHeader, Screen, ScreenFallback } from "@/components/onboarding/screen";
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
      <PageHeader
        backHref={SETTINGS_PATH}
        backLabel="Volver a Ajustes"
        title="Ajustes de alertas"
      />
      <AlertSettingsForm
        initial={settings}
        vapidKey={process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? ""}
      />
    </Screen>
  );
}
