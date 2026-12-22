-- Informes y gastos hormiga (issue 12, parte 1).
--
-- Cada persona elige hasta qué valor una compra pequeña puede ser hormiga, y los informes leen
-- los saldos de los bolsillos a la fecha de cierre de una quincena pasada.

alter table public.profiles
  add column ant_threshold integer not null default 20000
    check (ant_threshold > 0 and ant_threshold <= 2000000000);

comment on column public.profiles.ant_threshold is
  'Valor máximo de una compra para contarla como gasto hormiga.';

grant update (ant_threshold) on table public.profiles to authenticated;

/*
 * El saldo de cada bolsillo antes de una fecha: la misma cuenta de pocket_balances, solo con
 * los movimientos anteriores a p_before. Se calcula siempre desde los movimientos, así que una
 * corrección con fecha vieja cambia también los saldos de los cierres pasados.
 */
create function public.pocket_balances_at(p_before date)
returns table (pocket_id uuid, kind public.pocket_kind, name text, balance bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    p.id,
    p.kind,
    p.name,
    coalesce(sum(
      case
        when m.to_pocket_id = p.id then m.amount
        when m.kind = 'income' then m.amount
        else -m.amount
      end
    ) filter (where m.occurred_on < p_before), 0)::bigint
  from public.pockets p
  left join public.movements m on m.pocket_id = p.id or m.to_pocket_id = p.id
  group by p.id, p.kind, p.name
  order by p.kind, p.name;
$$;
revoke execute on function public.pocket_balances_at(date) from public, anon;
grant execute on function public.pocket_balances_at(date) to authenticated;
