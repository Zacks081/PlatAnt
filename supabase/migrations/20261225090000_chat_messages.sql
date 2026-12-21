-- Asistente (issue 11, parte 2): el historial del chat. Las preguntas de cada día también son el
-- contador de uso: se cuentan las del usuario con la fecha de hoy.

create table public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  body text not null check (char_length(body) between 1 and 4000),
  -- La fecha en la zona del usuario, para contar las preguntas del día.
  on_date date not null,
  created_at timestamptz not null default now()
);

comment on table public.chat_messages is
  'Lo que el usuario le preguntó al asistente y lo que le respondió. Sin borrar: también es el contador de uso.';

create index chat_messages_user_created on public.chat_messages (user_id, created_at desc);

alter table public.chat_messages enable row level security;

create policy "El dueño ve sus filas" on public.chat_messages
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "El dueño crea sus filas" on public.chat_messages
  for insert to authenticated with check ((select auth.uid()) = user_id);

grant select on table public.chat_messages to authenticated;
grant insert (role, body, on_date) on table public.chat_messages to authenticated;
