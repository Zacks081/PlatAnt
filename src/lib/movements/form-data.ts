import "server-only";

import type { Option } from "@/components/forms/fields";
import type { CurrentUser } from "@/lib/auth/session";
import { formatIsoDate, todayInTimeZone } from "@/lib/dates";
import { getCategories, getPockets, type Db, type MovementKind } from "@/lib/movements/data";
import { POCKET_LABELS } from "@/lib/movements/format";
import { DEFAULT_CATEGORIES } from "@/lib/movements/validation";

/** Lo que necesita el formulario de un movimiento: categorías, bolsillos y fechas. */
export async function movementFormData(
  db: Db,
  user: CurrentUser,
  kind: MovementKind,
  /** Al editar, la categoría que ya tiene el movimiento se ofrece aunque esté oculta. */
  currentCategoryId: string | null = null,
) {
  const [categories, pockets, card] = await Promise.all([
    getCategories(db, kind, { includeHidden: true }),
    getPockets(db),
    db.from("credit_cards").select("monthly_rate, rate_is_estimated").maybeSingle(),
  ]);
  const today = todayInTimeZone(user.timeZone);
  const isDefault = (name: string) => DEFAULT_CATEGORIES.includes(name);
  // Primero las categorías propias y después las que trae la app.
  const visible = categories
    .filter((category) => !category.archived_at || category.id === currentCategoryId)
    .sort((a, b) => Number(isDefault(a.name)) - Number(isDefault(b.name)));

  return {
    categories: visible.map((category): Option => ({ value: category.id, label: category.name })),
    otherCategoryId:
      visible.find((category) => category.name === "Otros" || category.name === "Otros ingresos")
        ?.id ?? null,
    /** El bolsillo de la tarjeta: al elegirlo se pregunta a cuántas cuotas. */
    cardPocketId: pockets.find((pocket) => pocket.kind === "credit_card")?.id ?? null,
    /** El interés de la tarjeta, para decir de cuánto queda cada cuota. */
    cardRate: card.data
      ? { monthly: Number(card.data.monthly_rate), estimated: card.data.rate_is_estimated }
      : null,
    // A la tarjeta no le entra plata: un ingreso va a la cuenta o al efectivo.
    pockets: pockets
      .filter((pocket) => kind === "expense" || pocket.kind !== "credit_card")
      .map((pocket): Option => ({
        value: pocket.id,
        label: POCKET_LABELS[pocket.kind] ?? pocket.name,
      })),
    today,
    todayIso: formatIsoDate(today),
    // Se pueden registrar movimientos de hasta dos años atrás.
    minDate: { year: today.year - 2, month: 1, day: 1 },
  };
}
