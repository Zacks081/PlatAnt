-- Alertas (issue 10): preferencias por usuario, suscripciones de notificaciones por dispositivo y
-- registro de lo que ya se avisó, para no repetirlo.

create table public.alert_settings (
  user_id uuid primary key default auth.uid() references public.profiles (id) on delete cascade,
  days_before smallint not null default 3 check (days_before in (1, 3, 5, 7)),
  same_day boolean not null default true,
  payday boolean not null default true,
  budgets boolean not null default true,
  cash_reminder boolean not null default false,
  updated_at timestamptz not null default now()
);

comment on table public.alert_settings is
  'Cómo quiere cada usuario sus alertas. Sin fila, valen los valores por defecto.';
comment on column public.alert_settings.days_before is 'Cuántos días antes de un pago se avisa.';
comment on column public.alert_settings.cash_reminder is 'Recordar cuadrar el efectivo cada domingo.';

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  endpoint text not null unique check (endpoint like 'https://%' and char_length(endpoint) <= 1000),
  p256dh text not null check (char_length(p256dh) <= 200),
  auth text not null check (char_length(auth) <= 100),
  created_at timestamptz not null default now()
);

comment on table public.push_subscriptions is
  'Un celular o navegador que aceptó notificaciones. Se borra si el navegador la da de baja.';

create index push_subscriptions_user on public.push_subscriptions (user_id);

create table public.sent_alerts (
  user_id uuid not null references public.profiles (id) on delete cascade,
  key text not null check (char_length(key) <= 200),
  sent_at timestamptz not null default now(),
  primary key (user_id, key)
);

comment on table public.sent_alerts is
  'Las alertas que ya llegaron al celular. Solo la escribe la tarea diaria, con la clave del servidor.';

alter table public.alert_settings enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.sent_alerts enable row level security;

create policy "El dueño ve sus filas" on public.alert_settings
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "El dueño crea sus filas" on public.alert_settings
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "El dueño cambia sus filas" on public.alert_settings
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create policy "El dueño ve sus filas" on public.push_subscriptions
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "El dueño crea sus filas" on public.push_subscriptions
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "El dueño borra sus filas" on public.push_subscriptions
  for delete to authenticated using ((select auth.uid()) = user_id);

create policy "El dueño ve sus filas" on public.sent_alerts
  for select to authenticated using ((select auth.uid()) = user_id);

grant select, insert on table public.alert_settings to authenticated;
grant update (days_before, same_day, payday, budgets, cash_reminder, updated_at)
  on table public.alert_settings to authenticated;
grant select, insert, delete on table public.push_subscriptions to authenticated;
grant select on table public.sent_alerts to authenticated;
