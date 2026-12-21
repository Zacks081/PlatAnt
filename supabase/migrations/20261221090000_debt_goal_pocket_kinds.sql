-- Deudas y metas (issue 9): cada deuda y cada meta tiene su propio bolsillo. Van en su propio
-- archivo porque un valor nuevo no se puede usar en la misma transacción que lo crea.
alter type public.pocket_kind add value if not exists 'debt';
alter type public.pocket_kind add value if not exists 'goal';
