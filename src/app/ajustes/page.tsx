import { ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";

import { PageHeader, Screen, ScreenFallback } from "@/components/onboarding/screen";
import { getAlertSettings } from "@/lib/alerts/data";
import { PASSWORD_PATH } from "@/lib/auth/recovery";
import { requireOnboardedUser } from "@/lib/auth/session";
import { getCard, getDebts, getFixedExpenses, getGoals } from "@/lib/onboarding/data";
import { stepPath, type StepNumber } from "@/lib/onboarding/steps";
import { formatMoney } from "@/lib/money";
import { getAntThreshold } from "@/lib/reports/data";
import { ANT_SETTINGS_PATH } from "@/lib/reports/paths";
import { createClient } from "@/lib/supabase/server";

import { signOut } from "../(auth)/actions";

export const metadata: Metadata = { title: "Ajustes" };

export default function SettingsPage() {
  return (
    <Suspense fallback={<ScreenFallback />}>
      <Settings />
    </Suspense>
  );
}

// Las filas no llevan esquinas redondeadas: la línea que las separa se curvaría en los bordes.
const rowClass = "flex min-h-14 items-center justify-between gap-3";

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      <h2 className="px-1 font-display text-lg font-semibold">{title}</h2>
      <div className="flex flex-col divide-y divide-border rounded-[24px] bg-card px-5">
        {children}
      </div>
    </section>
  );
}

function StepLink({ step, label, value }: { step: StepNumber; label: string; value: string }) {
  return (
    <Link
      href={stepPath(step)}
      className={`${rowClass} outline-none focus-visible:ring-3 focus-visible:ring-ring/50`}
    >
      <span>{label}</span>
      <span className="flex min-w-0 items-center gap-1 text-muted-foreground">
        <span className="truncate">{value}</span>
        <ChevronRight aria-hidden="true" className="size-[18px] shrink-0" />
      </span>
    </Link>
  );
}

async function Settings() {
  const user = await requireOnboardedUser();
  const db = await createClient();
  const [fixedExpenses, card, debts, goals, alertSettings, antThreshold] = await Promise.all([
    getFixedExpenses(db),
    getCard(db),
    getDebts(db),
    getGoals(db),
    getAlertSettings(db),
    getAntThreshold(db, user),
  ]);
  const count = (items: unknown[]) => (items.length > 0 ? String(items.length) : "Ninguno");

  return (
    <Screen>
      <PageHeader backHref="/" backLabel="Volver al inicio" title="Ajustes" />

      <Group title="Tu plata">
        <StepLink
          step={1}
          label="Ingresos y días de pago"
          value={user.payFrequency === "biweekly" ? "Quincenal" : "Mensual"}
        />
        <StepLink step={3} label="Gastos fijos" value={count(fixedExpenses)} />
        <StepLink
          step={4}
          label="Tarjeta de crédito"
          value={card ? `Corte el ${card.statement_day}` : "Sin registrar"}
        />
        <StepLink
          step={5}
          label="Deudas"
          value={debts.length > 0 ? String(debts.length) : "Ninguna"}
        />
        <StepLink
          step={6}
          label="Metas"
          value={goals.length > 0 ? String(goals.length) : "Ninguna"}
        />
      </Group>

      <Group title="Tus movimientos">
        <Link
          href="/ajustes/categorias"
          className={`${rowClass} outline-none focus-visible:ring-3 focus-visible:ring-ring/50`}
        >
          <span>Categorías</span>
          <ChevronRight aria-hidden="true" className="size-[18px] shrink-0 text-muted-foreground" />
        </Link>
        <Link
          href={ANT_SETTINGS_PATH}
          className={`${rowClass} outline-none focus-visible:ring-3 focus-visible:ring-ring/50`}
        >
          <span>Gastos hormiga</span>
          <span className="flex min-w-0 items-center gap-1 text-muted-foreground">
            <span className="truncate">
              hasta {formatMoney(antThreshold, { currency: user.currency })}
            </span>
            <ChevronRight aria-hidden="true" className="size-[18px] shrink-0" />
          </span>
        </Link>
      </Group>

      <Group title="Tu cuenta">
        <div className={rowClass}>
          <span>Nombre de usuario</span>
          <span className="truncate text-muted-foreground">{user.name}</span>
        </div>
        <Link
          href="/ajustes/alertas"
          className={`${rowClass} outline-none focus-visible:ring-3 focus-visible:ring-ring/50`}
        >
          <span>Alertas</span>
          <span className="flex min-w-0 items-center gap-1 text-muted-foreground">
            <span className="truncate">
              {alertSettings.daysBefore === 1
                ? "1 día antes"
                : `${alertSettings.daysBefore} días antes`}
            </span>
            <ChevronRight aria-hidden="true" className="size-[18px] shrink-0" />
          </span>
        </Link>
        <Link
          href={PASSWORD_PATH}
          className={`${rowClass} outline-none focus-visible:ring-3 focus-visible:ring-ring/50`}
        >
          <span>Cambiar contraseña</span>
          <ChevronRight aria-hidden="true" className="size-[18px] shrink-0 text-muted-foreground" />
        </Link>
        <form action={signOut}>
          <button
            type="submit"
            className={`${rowClass} w-full rounded-lg text-left font-semibold text-gasto outline-none focus-visible:ring-3 focus-visible:ring-ring/50`}
          >
            Cerrar sesión
          </button>
        </form>
        <Link
          href="/ajustes/borrar-cuenta"
          className={`${rowClass} outline-none focus-visible:ring-3 focus-visible:ring-ring/50`}
        >
          <span>Borrar mi cuenta</span>
          <ChevronRight aria-hidden="true" className="size-[18px] shrink-0 text-muted-foreground" />
        </Link>
      </Group>
    </Screen>
  );
}
