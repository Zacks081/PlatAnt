import "server-only";

import { notFound } from "next/navigation";
import { z } from "zod";

import { parseIsoDate, todayInTimeZone, type CalendarDate } from "@/lib/dates";
import { openApp, type Db } from "@/lib/movements/data";

import type { Goal } from "./schedule";

export type GoalData = Goal & { pocketId: string };

/**
 * Las metas con lo ahorrado en cada una y sus aportes y retiros, de la más antigua a la más
 * nueva. Con `id`, solo esa (o ninguna, si no existe o es de otra persona).
 */
export async function getGoalsData(db: Db, timeZone: string, id?: string): Promise<GoalData[]> {
  let query = db
    .from("goals")
    .select(
      "id, name, target_amount, target_date, contribution, split, created_at, pockets!pockets_goal_fkey(id)",
    )
    .order("created_at");
  if (id) query = query.eq("id", id);
  const [goals, balances] = await Promise.all([query, db.rpc("pocket_balances")]);
  if (goals.error || balances.error) throw new Error("No se pudieron cargar las metas.");

  const pocketIds = goals.data.map((goal) => goal.pockets[0]?.id).filter(Boolean) as string[];
  const moves = pocketIds.length
    ? await db
        .from("movements")
        .select("amount, occurred_on, pocket_id, to_pocket_id")
        .eq("kind", "transfer")
        .or(`pocket_id.in.(${pocketIds}),to_pocket_id.in.(${pocketIds})`)
    : { data: [], error: null };
  if (moves.error) throw new Error("No se pudieron cargar los aportes de las metas.");

  const dateOf = (iso: string) => parseIsoDate(iso) as CalendarDate;
  return goals.data.map((goal) => {
    const pocketId = goal.pockets[0]?.id ?? "";
    return {
      id: goal.id,
      name: goal.name,
      pocketId,
      target: goal.target_amount,
      targetDate: goal.target_date ? dateOf(goal.target_date) : null,
      contribution: goal.contribution,
      split: goal.split,
      createdOn: todayInTimeZone(timeZone, new Date(goal.created_at)),
      saved: Number(balances.data.find((row) => row.pocket_id === pocketId)?.balance ?? 0),
      moves: moves.data
        .filter((move) => move.to_pocket_id === pocketId || move.pocket_id === pocketId)
        .map((move) => ({
          on: dateOf(move.occurred_on),
          amount: move.to_pocket_id === pocketId ? move.amount : -move.amount,
        })),
    };
  });
}

/** Abre la app y carga una meta por su id; 404 si no existe o es de otra persona. */
export async function openGoal(params: Promise<{ id: string }>) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const { user, db } = await openApp();
  const [goal] = await getGoalsData(db, user.timeZone, id);
  if (!goal) notFound();
  return { user, db, goal };
}
