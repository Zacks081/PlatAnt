-- Revisión de seguridad (issue 13).
--
--   1. Cinco tablas nacieron con los permisos amplios que Supabase da por defecto. La seguridad
--      por fila ya las protegía, pero cada rol debe tener solo lo que usa.
--   2. Lo que se cree de aquí en adelante nace sin permisos: hay que darlos a propósito.
--   3. Un contador de intentos para frenar a quien adivina contraseñas o abusa del asistente.
--   4. Las notificaciones solo salen hacia los servicios de los navegadores.

-- ---------------------------------------------------------------------------
-- Permisos
-- ---------------------------------------------------------------------------

revoke all on table
  public.ai_insights, public.alert_settings, public.chat_messages,
  public.push_subscriptions, public.sent_alerts
from anon, authenticated;

grant select, insert, update on table public.ai_insights, public.alert_settings to authenticated;
grant select, insert on table public.chat_messages to authenticated;
grant select, insert, delete on table public.push_subscriptions to authenticated;
grant select on table public.sent_alerts to authenticated;

-- Son funciones de disparadores: corren solas, nadie tiene que poder llamarlas.
revoke execute on function
  public.check_movement_category(), public.check_profile_time_zone(), public.set_updated_at(),
  public.debt_pocket(), public.goal_pocket()
from public, anon, authenticated;

alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from anon, authenticated;
-- El permiso de «todo el mundo» sobre las funciones nuevas solo se puede quitar de forma global.
alter default privileges revoke execute on functions from public;

-- ---------------------------------------------------------------------------
-- Límite de intentos
-- ---------------------------------------------------------------------------

create table public.rate_limits (
  key text primary key check (char_length(key) between 1 and 200),
  hits integer not null,
  resets_at timestamptz not null
);

comment on table public.rate_limits is
  'Intentos recientes por clave (entrar, borrar la cuenta, asistente). Solo la usa el servidor; los correos y direcciones van convertidos en una huella (hash).';

-- Sin políticas ni permisos: ningún usuario la ve ni la toca.
alter table public.rate_limits enable row level security;
revoke all on table public.rate_limits from anon, authenticated;

/*
 * Cuenta un intento y dice si se permite: hasta `p_limit` por cada `p_minutes`, desde el primero.
 * Contar y revisar es un solo paso, así que mandar muchos a la vez no se salta el límite.
 */
create function public.take_attempt(p_key text, p_limit integer, p_minutes integer)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_hits integer;
begin
  delete from public.rate_limits where resets_at < now() - interval '1 day';
  insert into public.rate_limits as r (key, hits, resets_at)
  values (p_key, 1, now() + make_interval(mins => p_minutes))
  on conflict (key) do update set
    hits = case when r.resets_at <= now() then 1 else least(r.hits, p_limit) + 1 end,
    resets_at = case when r.resets_at <= now() then excluded.resets_at else r.resets_at end
  returning hits into v_hits;
  return v_hits <= p_limit;
end;
$$;

revoke execute on function public.take_attempt(text, integer, integer) from public, anon, authenticated;
grant execute on function public.take_attempt(text, integer, integer) to service_role;

-- ---------------------------------------------------------------------------
-- Notificaciones
-- ---------------------------------------------------------------------------

-- El servidor le escribe a esta dirección, y la manda el navegador: sin esta regla, alguien podría
-- hacer que el servidor llame a cualquier sitio. `not valid`: las filas de antes no se tocan.
alter table public.push_subscriptions
  add constraint push_subscriptions_known_service check (
    endpoint ~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)/'
  ) not valid;
