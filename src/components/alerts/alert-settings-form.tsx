"use client";

import { useEffect, useState, useTransition, type ReactNode } from "react";

import {
  deletePushSubscription,
  savePushSubscription,
  saveAlertSettings,
} from "@/app/ajustes/alertas/actions";
import { DAYS_BEFORE_OPTIONS, type AlertSettings } from "@/lib/alerts/alerts";
import { cn } from "@/lib/utils";

type PushState = "loading" | "unsupported" | "denied" | "on" | "off";

const SAVE_ERROR = "No pudimos guardar. Intenta de nuevo en un momento.";

const PUSH_NOTES: Record<PushState, string> = {
  loading: "",
  on: "Llegan a las 10 a. m. y no muestran valores ni nombres: los detalles los ves al abrir PlatAnt.",
  off: "Llegan a las 10 a. m. y no muestran valores ni nombres: los detalles los ves al abrir PlatAnt.",
  denied:
    "Las bloqueaste en este navegador. Para recibirlas, permítelas en los ajustes del navegador.",
  unsupported:
    "Este navegador no recibe notificaciones. En el celular, instala PlatAnt en la pantalla de inicio.",
};

function Switch({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative h-8 w-[52px] shrink-0 rounded-full outline-none transition-colors after:absolute after:-inset-1.5 after:content-[''] focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50",
        checked ? "bg-libre" : "bg-[#2a302c]",
      )}
    >
      <span
        className={cn(
          "absolute top-[3px] size-[26px] rounded-full transition-all",
          checked ? "right-[3px] bg-background" : "left-[3px] bg-muted-foreground",
        )}
      />
    </button>
  );
}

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

function Row({ children }: { children: ReactNode }) {
  return <div className="flex min-h-14 items-center justify-between gap-3 py-2">{children}</div>;
}

/** El navegador pide la clave pública en bytes, no en el texto base64url con que se guarda. */
function keyBytes(key: string) {
  const base64 = (key + "=".repeat((4 - (key.length % 4)) % 4))
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

/** Si este navegador puede recibir notificaciones y si ya está suscrito. */
async function readPushState(vapidKey: string): Promise<PushState> {
  if (!vapidKey || !("serviceWorker" in navigator) || !("PushManager" in window)) {
    return "unsupported";
  }
  if (Notification.permission === "denied") return "denied";
  try {
    const registration = await navigator.serviceWorker.getRegistration("/");
    return (await registration?.pushManager.getSubscription()) ? "on" : "off";
  } catch {
    return "off";
  }
}

export function AlertSettingsForm({
  initial,
  vapidKey,
}: {
  initial: AlertSettings;
  vapidKey: string;
}) {
  const [settings, setSettings] = useState(initial);
  const [push, setPush] = useState<PushState>("loading");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    readPushState(vapidKey).then(setPush);
  }, [vapidKey]);

  function change(patch: Partial<AlertSettings>) {
    const previous = settings;
    const next = { ...settings, ...patch };
    setSettings(next);
    setError(null);
    startTransition(async () => {
      const result = await saveAlertSettings(next);
      if (!result.ok) {
        setSettings(previous);
        setError(SAVE_ERROR);
      }
    });
  }

  function togglePush(on: boolean) {
    setError(null);
    startTransition(async () => {
      try {
        // El permiso se pide de primero: algunos celulares solo lo muestran justo después del toque.
        const permission = on ? await Notification.requestPermission() : null;
        await navigator.serviceWorker.register("/sw.js", { scope: "/" });
        // Suscribirse exige el service worker ya activo, no solo registrado.
        const registration = await navigator.serviceWorker.ready;
        if (!on) {
          const subscription = await registration.pushManager.getSubscription();
          if (subscription) {
            await deletePushSubscription(subscription.endpoint);
            await subscription.unsubscribe();
          }
          setPush("off");
          return;
        }
        if (permission !== "granted") {
          setPush(permission === "denied" ? "denied" : "off");
          return;
        }
        const subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: keyBytes(vapidKey),
        });
        const result = await savePushSubscription(subscription.toJSON());
        if (!result.ok) {
          await subscription.unsubscribe();
          setError(SAVE_ERROR);
          return;
        }
        setPush("on");
      } catch {
        setError("No pudimos activar las notificaciones en este navegador.");
      }
    });
  }

  return (
    <>
      <div className="flex flex-col gap-2.5">
        <Group title="Activar Notificaciones">
          <Row>
            <span>Notificaciones</span>
            <Switch
              label="Notificaciones"
              checked={push === "on"}
              disabled={
                pending || push === "loading" || push === "unsupported" || push === "denied"
              }
              onChange={togglePush}
            />
          </Row>
        </Group>
        <p className="px-1 text-[13px] text-muted-foreground">{PUSH_NOTES[push]}</p>
      </div>

      <Group title="Pagos">
        <Row>
          <span>Avisar antes</span>
          <div role="radiogroup" aria-label="Días antes" className="flex gap-1.5">
            {DAYS_BEFORE_OPTIONS.map((days) => {
              const checked = settings.daysBefore === days;
              return (
                <button
                  key={days}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  aria-label={days === 1 ? "1 día" : `${days} días`}
                  onClick={() => !checked && change({ daysBefore: days })}
                  className={cn(
                    "h-11 min-w-11 rounded-full px-3 font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                    checked
                      ? "bg-foreground text-background"
                      : "bg-background text-muted-foreground",
                  )}
                >
                  {days === 1 ? "1 día" : days}
                </button>
              );
            })}
          </div>
        </Row>
        <Row>
          <span>Avisar el mismo día</span>
          <Switch
            label="Avisar el mismo día"
            checked={settings.sameDay}
            onChange={(sameDay) => change({ sameDay })}
          />
        </Row>
      </Group>

      <Group title="Otros avisos">
        <Row>
          <span>¿Ya te pagaron?</span>
          <Switch
            label="¿Ya te pagaron?"
            checked={settings.payday}
            onChange={(payday) => change({ payday })}
          />
        </Row>
        <Row>
          <span>Presupuestos cerca o pasados</span>
          <Switch
            label="Presupuestos cerca o pasados"
            checked={settings.budgets}
            onChange={(budgets) => change({ budgets })}
          />
        </Row>
        <Row>
          <span className="flex flex-col gap-0.5">
            <span>Cuadrar el efectivo</span>
            <span className="text-[13px] text-muted-foreground">Cada domingo</span>
          </span>
          <Switch
            label="Cuadrar el efectivo cada domingo"
            checked={settings.cashReminder}
            onChange={(cashReminder) => change({ cashReminder })}
          />
        </Row>
      </Group>

      {error && (
        <p role="alert" className="px-1 text-sm text-gasto">
          {error}
        </p>
      )}
    </>
  );
}
