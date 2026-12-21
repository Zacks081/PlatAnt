-- Asistente (issue 11, parte 1): el primer análisis y el consejo de cada día, uno por usuario y
-- por fecha. Se guarda para no volver a pedirlo a Gemini en cada visita.

create table public.ai_insights (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  on_date date not null,
  kind text not null check (kind in ('first', 'daily')),
  status text not null default 'pending' check (status in ('pending', 'ready', 'failed')),
  body text check (char_length(body) <= 2000),
  model text check (char_length(model) <= 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, on_date),
  check (status <> 'ready' or body is not null)
);

comment on table public.ai_insights is
  'Lo que el asistente le dijo a cada usuario cada día. Uno por fecha: la única fila evita pedirlo dos veces.';
comment on column public.ai_insights.status is
  'pending mientras se pide a Gemini, ready con el texto, failed si Gemini no respondió.';

alter table public.ai_insights enable row level security;

create policy "El dueño ve sus filas" on public.ai_insights
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "El dueño crea sus filas" on public.ai_insights
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "El dueño cambia sus filas" on public.ai_insights
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

grant select on table public.ai_insights to authenticated;
grant insert (on_date, kind, status) on table public.ai_insights to authenticated;
grant update (status, body, model, updated_at) on table public.ai_insights to authenticated;
