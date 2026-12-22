"use client";

import { ArrowUp } from "lucide-react";
import { useEffect, useRef, useState, useTransition } from "react";

import { sendQuestion } from "@/app/(app)/asistente/actions";
import { cn } from "@/lib/utils";

import { Formatted } from "./formatted";

type Message = { id: string; role: "user" | "assistant" | "error"; body: string };

const SUGGESTIONS = ["¿Cómo voy?", "¿En qué gasté más?"];
const MAX_LENGTH = 500;

/** La conversación con el asistente. Nada de lo que se diga aquí registra ni cambia datos. */
export function ChatBox({
  initial,
  left: initialLeft,
  limit,
}: {
  initial: { id: string; role: "user" | "assistant"; body: string }[];
  left: number;
  limit: number;
}) {
  const [messages, setMessages] = useState<Message[]>(initial);
  const [left, setLeft] = useState(initialLeft);
  const [question, setQuestion] = useState("");
  const [pending, startTransition] = useTransition();
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [messages, pending]);

  function ask(text: string) {
    const body = text.trim();
    if (!body || pending || left === 0) return;
    setQuestion("");
    setMessages((list) => [...list, { id: crypto.randomUUID(), role: "user", body }]);
    startTransition(async () => {
      const result = await sendQuestion(body).catch(() => ({
        error: "No pudimos enviar tu pregunta. Revisa tu conexión e intenta de nuevo.",
      }));
      if ("reply" in result) {
        setLeft((count) => count - 1);
        setMessages((list) => [
          ...list,
          { id: crypto.randomUUID(), role: "assistant", body: result.reply },
        ]);
        return;
      }
      if ("limit" in result) setLeft(0);
      // La pregunta no contó: vuelve a la caja para intentarlo otra vez.
      setQuestion(body);
      setMessages((list) => [
        ...list.slice(0, -1),
        { id: crypto.randomUUID(), role: "error", body: result.error },
      ]);
    });
  }

  return (
    <>
      <div className="flex flex-col gap-4" aria-live="polite">
        {messages.map((message) => (
          <p
            key={message.id}
            className={cn(
              "max-w-[85%] rounded-[24px] px-5 py-4",
              message.role === "user"
                ? "self-end rounded-br-md bg-libre font-medium text-background"
                : "self-start rounded-bl-md bg-card",
              message.role === "error" && "text-estado-malo-texto",
            )}
          >
            {message.role === "assistant" ? <Formatted text={message.body} /> : message.body}
          </p>
        ))}
        {pending && (
          <p className="self-start rounded-[24px] rounded-bl-md bg-card px-5 py-4 text-muted-foreground">
            Pensando…
          </p>
        )}
        <div ref={end} className="h-36" />
      </div>

      {/* Sugerencias y caja de pregunta, encima de la barra de abajo. */}
      <div className="fixed inset-x-0 bottom-[88px] z-10 mx-auto flex w-full max-w-md flex-col gap-2.5 bg-gradient-to-t from-background from-70% to-transparent px-4 pt-4">
        {left === 0 ? (
          <p className="rounded-[24px] bg-card px-5 py-4 text-muted-foreground">
            Ya hiciste las {limit} preguntas de hoy. Puedes volver a preguntar mañana, desde las 12
            de la noche.
          </p>
        ) : (
          <>
            <div className="flex gap-2 overflow-x-auto">
              {SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  disabled={pending}
                  onClick={() => ask(suggestion)}
                  className="h-11 shrink-0 rounded-full border border-border px-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
                >
                  {suggestion}
                </button>
              ))}
            </div>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                ask(question);
              }}
              className="flex h-14 items-center gap-2 rounded-full bg-card pr-1.5 pl-5 focus-within:ring-3 focus-within:ring-ring/50"
            >
              <input
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
                maxLength={MAX_LENGTH}
                placeholder="Pregúntale algo"
                aria-label="Tu pregunta"
                enterKeyHint="send"
                className="h-11 min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
              />
              <button
                type="submit"
                aria-label="Enviar"
                disabled={pending || !question.trim()}
                className="flex size-11 shrink-0 items-center justify-center rounded-full bg-secondary outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
              >
                <ArrowUp aria-hidden="true" className="size-5" />
              </button>
            </form>
            {left <= 5 && (
              <p className="px-1 text-[13px] text-muted-foreground">
                {left === 1 ? "Te queda 1 pregunta hoy." : `Te quedan ${left} preguntas hoy.`}
              </p>
            )}
          </>
        )}
      </div>
    </>
  );
}
