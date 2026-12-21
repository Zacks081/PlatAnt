"use client";

import { Bell } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";

import type { Alert, AlertTone } from "@/lib/alerts/alerts";
import { cn } from "@/lib/utils";

const DOT: Record<AlertTone, string> = {
  bad: "bg-gasto",
  warn: "bg-apartado",
  info: "bg-muted-foreground",
  action: "bg-libre",
};

/**
 * La campana del encabezado. Lleva un punto si hay alertas (coral si alguna es grave) y al
 * tocarla despliega los mensajes encima de la pantalla. Cada mensaje lleva a lo suyo.
 */
export function AlertsPanel({ alerts }: { alerts: Alert[] }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const bad = alerts.some((alert) => alert.tone === "bad");

  useEffect(() => {
    if (!open) return;
    panel.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const label =
    alerts.length === 0
      ? "Alertas: no tienes"
      : `Alertas: ${alerts.length === 1 ? "tienes 1" : `tienes ${alerts.length}`}`;

  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "relative z-50 flex size-11 items-center justify-center rounded-full text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
          open && "bg-secondary text-foreground",
        )}
      >
        <Bell aria-hidden="true" className="size-[22px]" strokeWidth={1.8} />
        {alerts.length > 0 && (
          <span
            aria-hidden="true"
            className={cn(
              "absolute top-2.5 right-[11px] size-[9px] rounded-full ring-2 ring-background",
              bad ? "bg-gasto" : "bg-apartado",
            )}
          />
        )}
      </button>

      {open && (
        <div className="fixed inset-0 z-40">
          <button
            type="button"
            aria-label="Cerrar alertas"
            tabIndex={-1}
            onClick={() => setOpen(false)}
            className="absolute inset-0 bg-[rgb(5_7_6/0.72)]"
          />
          <div
            ref={panel}
            id={panelId}
            role="dialog"
            aria-modal="true"
            aria-label="Alertas"
            tabIndex={-1}
            className="relative mx-auto mt-[68px] w-[calc(100%-24px)] max-w-[424px] outline-none"
          >
            <div className="flex max-h-[calc(100dvh-140px)] flex-col overflow-y-auto rounded-[24px] border border-border bg-[#151917] px-2 pt-1.5 pb-2 shadow-[0_16px_40px_rgb(0_0_0/0.5)]">
              <h2 className="px-3 pt-2.5 pb-1.5 text-[13px] font-semibold text-muted-foreground">
                Alertas
              </h2>
              {alerts.length === 0 ? (
                <p className="px-3 pt-1 pb-3">No tienes alertas. Vas al día.</p>
              ) : (
                <ul className="flex flex-col">
                  {alerts.map((alert) => (
                    <li key={alert.notifyKey ?? alert.href + alert.text.name + alert.kind}>
                      <Link
                        href={alert.href}
                        onClick={() => setOpen(false)}
                        className={cn(
                          "flex items-start gap-3 rounded-2xl p-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-secondary",
                          alert.kind === "late" && "bg-estado-malo-fondo",
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn("mt-1.5 size-2 shrink-0 rounded-full", DOT[alert.tone])}
                        />
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span>
                            {alert.text.before}
                            {alert.text.name && (
                              <span className="font-semibold">{alert.text.name}</span>
                            )}
                            {alert.text.after}
                          </span>
                          <span
                            className={cn(
                              "text-[13px]",
                              alert.kind === "late"
                                ? "text-estado-malo-texto"
                                : "text-muted-foreground",
                            )}
                          >
                            {alert.when}
                          </span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
