-- Metas de ahorro (issue 9, parte 2).
--
-- Cada meta tiene su bolsillo, como los gastos fijos: aportar es un traslado de la cuenta o el
-- efectivo a la meta, y sacar es el traslado de vuelta. La plata sigue en el banco (o en
-- efectivo), así que cuenta en el saldo real de la cuenta y del efectivo, pero no está libre.
-- Una meta tiene fecha, aporte fijo, o las dos cosas.

alter table public.goals
  alter column target_date drop not null,
  add column contribution integer check (contribution is null or contribution > 0),
  add constraint goals_has_plan check (target_date is not null or contribution is not null);

comment on column public.goals.contribution is
  'Aporte fijo por cada pago (quincena). Vacío: se sugiere con lo que falta y la fecha.';

grant update (contribution) on table public.goals to authenticated;

-- ---------------------------------------------------------------------------
-- Un bolsillo por meta
-- ---------------------------------------------------------------------------

alter table public.pockets
  add column goal_id uuid,
  add constraint pockets_goal_fkey
    foreign key (user_id, goal_id) references public.goals (user_id, id) on delete cascade,
  add constraint pockets_goal_kind check ((kind = 'goal') = (goal_id is not null));

comment on column public.pockets.goal_id is 'La meta de este bolsillo. Se borra con ella.';

create unique index pockets_one_per_goal on public.pockets (goal_id) where goal_id is not null;

/*
 * El bolsillo de cada meta: se crea con ella y se renombra con ella. Al borrarla, lo ahorrado
 * vuelve a la cuenta o al efectivo de donde salió: se borran sus aportes y retiros (son solo
 * traslados), así que la cuenta queda como si nunca se hubiera apartado.
 */
create function public.goal_pocket()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pocket uuid;
begin
  if tg_op = 'INSERT' then
    insert into public.pockets (user_id, kind, name, goal_id)
    values (new.user_id, 'goal', left(new.name, 40), new.id);
    return new;
  end if;

  select id into v_pocket from public.pockets where goal_id = coalesce(new.id, old.id);

  if tg_op = 'UPDATE' then
    update public.pockets set name = left(new.name, 40) where id = v_pocket;
    return new;
  end if;

  delete from public.movements where pocket_id = v_pocket or to_pocket_id = v_pocket;
  return old;
end;
$$;

create trigger goals_pocket_insert after insert on public.goals
  for each row execute function public.goal_pocket();
create trigger goals_pocket_rename after update of name on public.goals
  for each row execute function public.goal_pocket();
create trigger goals_pocket_delete before delete on public.goals
  for each row execute function public.goal_pocket();

insert into public.pockets (user_id, kind, name, goal_id)
select g.user_id, 'goal', left(g.name, 40), g.id from public.goals g;

-- ---------------------------------------------------------------------------
-- Lo ahorrado en las metas cuenta en el saldo real de la cuenta y del efectivo
-- ---------------------------------------------------------------------------

-- Cuánto de un bolsillo (gasto fijo o meta) salió de la cuenta o del efectivo.
create or replace function public.fixed_pocket_funds(p_pocket uuid, p_kind public.pocket_kind)
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(sum(case
    when m.to_pocket_id = p.id and source.kind = p_kind then m.amount
    when m.pocket_id = p.id and m.kind = 'transfer' and target.kind = p_kind then -m.amount
    when m.pocket_id = p.id and m.kind = 'income' and m.fixed_source = p_kind then m.amount
    when m.pocket_id = p.id and m.kind = 'expense' and m.fixed_source = p_kind then -m.amount
    else 0
  end), 0)::bigint
  from public.pockets p
  join public.movements m on m.pocket_id = p.id or m.to_pocket_id = p.id
  join public.pockets source on source.id = m.pocket_id
  left join public.pockets target on target.id = m.to_pocket_id
  where p.id = p_pocket and p.kind in ('fixed_expense', 'goal');
$$;

create or replace function public.reconciliation_balance(p_kind public.pocket_kind)
returns bigint
language sql
stable
security invoker
set search_path = ''
as $$
  select coalesce(sum(case
    when p.kind = p_kind then public.pocket_balance(p.id)
    else public.fixed_pocket_funds(p.id, p_kind)
  end), 0)::bigint
  from public.pockets p
  where p.user_id = (select auth.uid())
    and p_kind in ('account', 'cash')
    and p.kind in (p_kind, 'fixed_expense', 'goal');
$$;
