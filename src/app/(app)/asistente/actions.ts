"use server";

import { z } from "zod";

import { askAssistant, CHAT_ERRORS, MAX_QUESTION_LENGTH } from "@/lib/assistant/chat";
import { openApp } from "@/lib/movements/data";

const questionSchema = z.string().trim().min(1).max(MAX_QUESTION_LENGTH);

export async function sendQuestion(
  question: string,
): Promise<{ reply: string } | { error: string; limit?: true }> {
  const { user, db } = await openApp();
  const parsed = questionSchema.safeParse(question);
  if (!parsed.success) {
    return { error: `Escribe una pregunta de máximo ${MAX_QUESTION_LENGTH} letras.` };
  }
  const result = await askAssistant(db, user, parsed.data);
  if ("reply" in result) return result;
  return { error: CHAT_ERRORS[result.error], ...(result.error === "limit" && { limit: true }) };
}
