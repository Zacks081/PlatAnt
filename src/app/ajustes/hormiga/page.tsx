import { ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { BackLink, Screen, ScreenFallback } from "@/components/onboarding/screen";
import { AntThresholdForm } from "@/components/reports/ant-threshold-form";
import { getCategories, openApp } from "@/lib/movements/data";
import { SETTINGS_PATH } from "@/lib/onboarding/steps";
import { getAntThreshold } from "@/lib/reports/data";
import { ANT_MIN_REPEATS } from "@/lib/reports/reports";

import { saveAntThreshold } from "./actions";

export const metadata: Metadata = { title: "Gastos hormiga" };

export default function AntSettingsPage() {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <AntSettings />
    </Suspense>
  );
}

async function AntSettings() {
  const { user, db } = await openApp();
  const [threshold, categories] = await Promise.all([
    getAntThreshold(db, user),
    getCategories(db, "expense"),
  ]);
  const marked = categories.filter((category) => category.is_ant).map((category) => category.name);
  return (
    <Screen>
      <header className="flex min-h-11 items-center gap-3">
        <BackLink href={SETTINGS_PATH} label="Volver a Ajustes" />
        <h1 className="font-display text-[28px] font-bold tracking-[-0.02em]">Gastos hormiga</h1>
      </header>
      <AntThresholdForm
        action={saveAntThreshold}
        threshold={threshold}
        help={`Cuentan como hormiga cuando se repiten ${ANT_MIN_REPEATS} veces o más en la misma categoría durante la quincena o el mes. En una categoría marcada como hormiga cuentan desde la primera.`}
      />
      <Link
        href="/ajustes/categorias"
        className="flex min-h-16 items-center justify-between gap-3 rounded-[24px] bg-card px-5 py-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <span className="flex min-w-0 flex-col gap-0.5">
          <span>Categorías marcadas como hormiga</span>
          <span className="truncate text-[13px] text-muted-foreground">
            {marked.length > 0 ? marked.join(", ") : "Ninguna"}
          </span>
        </span>
        <ChevronRight aria-hidden="true" className="size-[18px] shrink-0 text-muted-foreground" />
      </Link>
    </Screen>
  );
}
