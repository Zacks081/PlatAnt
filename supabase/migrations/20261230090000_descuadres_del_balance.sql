-- Cuatro descuadres del balance:
--   1. Borrar una meta con plata «ya separada» desde la configuración la desaparecía.
--   2. Borrar y rehacer un gasto fijo en la configuración inicial contaba su plata dos veces.
--   3. Anotar un gasto que un cuadre ya había descontado lo restaba otra vez.
--   4. Lo mismo con un gasto de antes de configurar la app.

-- ---------------------------------------------------------------------------
-- Movimientos que ya estaban contados
-- ---------------------------------------------------------------------------

alter table public.movements
  add column counted_on date,
  add constraint movements_counted_is_manual check (
    counted_on is null
    or (origin = 'manual' and kind <> 'transfer' and parent_id is null and counted_on >= occurred_on)
  );

comment on column public.movements.counted_on is
  'El día en que se contó el saldo (configuración o cuadre) y este gasto o ingreso ya estaba incluido: no cambia el saldo, le pone nombre a esa plata.';

grant update (counted_on) on table public.movements to authenticated;

-- El día en que el usuario terminó la configuración: ese día dijo cuánto tenía.
create function public.setup_day(p_user uuid)
returns date
language sql
stable
security invoker
set search_path = ''
as $$
  select (min(p.created_at) at time zone u.time_zone)::date
  from public.pay_periods p
  join public.profiles u on u.id = p.user_id
  where p.user_id = p_user
  group by u.time_zone;
$$;

/*
 * Qué día se contó la plata que ya podía incluir un movimiento de esa fecha: el de la
 * configuración o el primer cuadre que vino después. Nulo si no se ha contado desde entonces.
 * shortcut: un cuadre sin diferencia no deja registro y no se ve aquí; si hace falta, guardar
 * la fecha de cada cuadre.
 */
create function public.balance_counted_on(p_pocket uuid, p_on date)
returns date
language sql
stable
security invoker
set search_path = ''
as $$
  select case
    when p_on <= public.setup_day(p.user_id) then public.setup_day(p.user_id)
    else (
      select min(c.day)
      from (
        select m.occurred_on as day from public.movements m
        where m.pocket_id = p.id and m.origin = 'reconciliation'
        union all
        select m.counted_on from public.movements m where m.pocket_id = p.id
      ) c
      where c.day >= p_on
    )
  end
  from public.pockets p
  where p.id = p_pocket and p.user_id = (select auth.uid()) and p.kind in ('account', 'cash');
$$;

-- Suma (o resta) al saldo inicial del bolsillo o a su cuadre de ese día. Si queda en cero se
-- borra; si no existe, se crea. Solo la usan los disparadores de abajo.
create function public.shift_counted(
  p_user uuid,
  p_pocket uuid,
  p_origin public.movement_origin,
  p_on date,
  p_delta bigint
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.movements;
  v_total bigint;
begin
  perform pg_advisory_xact_lock(hashtext('pay:' || p_user::text));
  select * into v_row from public.movements
  where user_id = p_user and pocket_id = p_pocket and origin = p_origin
    and (p_origin = 'opening_balance' or occurred_on = p_on)
  order by created_at, id
  limit 1;

  v_total := p_delta
    + coalesce(case when v_row.kind = 'income' then v_row.amount else -v_row.amount end, 0);

  if v_total = 0 then
    delete from public.movements where id = v_row.id;
  elsif v_row.id is null then
    insert into public.movements (user_id, kind, origin, amount, occurred_on, pocket_id)
    values (
      p_user,
      case when v_total > 0 then 'income' else 'expense' end::public.movement_kind,
      p_origin, abs(v_total), p_on, p_pocket
    );
  else
    update public.movements
    set kind = case when v_total > 0 then 'income' else 'expense' end::public.movement_kind,
      amount = abs(v_total)
    where id = v_row.id;
  end if;
end;
$$;

/*
 * Un movimiento ya contado no cambia el saldo: lo que resta (o suma) se le quita al cuadre o al
 * saldo inicial que lo traía. Al editarlo o borrarlo se rehace la cuenta.
 */
create function public.movement_counted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.movements;
  v_sign integer;
  v_setup date;
begin
  for v_sign in select unnest(array[-1, 1]) loop
    if v_sign = -1 then
      continue when tg_op = 'INSERT';
      v_row := old;
    else
      continue when tg_op = 'DELETE';
      v_row := new;
    end if;
    continue when v_row.counted_on is null;

    v_setup := public.setup_day(v_row.user_id);
    if v_row.counted_on <= v_setup then
      perform public.shift_counted(
        v_row.user_id, v_row.pocket_id, 'opening_balance',
        (select min(started_on) - 1 from public.pay_periods where user_id = v_row.user_id),
        v_sign * (case when v_row.kind = 'expense' then v_row.amount else -v_row.amount end)
      );
    else
      perform public.shift_counted(
        v_row.user_id, v_row.pocket_id, 'reconciliation', v_row.counted_on,
        v_sign * (case when v_row.kind = 'expense' then v_row.amount else -v_row.amount end)
      );
    end if;
  end loop;
  return null;
end;
$$;

-- Solo lo que hace el usuario, no lo que hacen otros disparadores (ni borrar la cuenta entera).
create trigger movements_counted
  after insert or update or delete on public.movements
  for each row when (pg_trigger_depth() = 0)
  execute function public.movement_counted();

-- Si se borra el cuadre, lo que se había contado en él pasa a ser un movimiento normal.
create function public.reconciliation_deleted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.movements m set counted_on = null
  where m.pocket_id = old.pocket_id and m.counted_on = old.occurred_on
    and m.counted_on > public.setup_day(old.user_id)
    and not exists (
      select 1 from public.movements r
      where r.pocket_id = old.pocket_id and r.origin = 'reconciliation'
        and r.occurred_on = old.occurred_on
    );
  return null;
end;
$$;

create trigger movements_reconciliation_deleted
  after delete on public.movements
  for each row when (old.origin = 'reconciliation' and pg_trigger_depth() = 0)
  execute function public.reconciliation_deleted();

revoke execute on function public.setup_day(uuid) from public, anon;
revoke execute on function public.balance_counted_on(uuid, date) from public, anon;
revoke execute on function public.shift_counted(uuid, uuid, public.movement_origin, date, bigint)
  from public, anon, authenticated;
revoke execute on function public.movement_counted() from public, anon, authenticated;
revoke execute on function public.reconciliation_deleted() from public, anon, authenticated;
grant execute on function public.setup_day(uuid) to authenticated;
grant execute on function public.balance_counted_on(uuid, date) to authenticated;

-- ---------------------------------------------------------------------------
-- Borrar una meta
-- ---------------------------------------------------------------------------

/*
 * Al borrar una meta, sus aportes y retiros se quitan (son traslados) y lo que ya tenía separado
 * desde la configuración pasa a la cuenta. Durante la configuración simplemente se quita: ahí la
 * cuenta es solo lo disponible.
 */
create or replace function public.goal_pocket()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pocket uuid;
  v_opening public.movements;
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

  select * into v_opening from public.movements
  where pocket_id = v_pocket and origin = 'opening_balance';
  delete from public.movements where pocket_id = v_pocket or to_pocket_id = v_pocket;
  if v_opening.id is not null
    and exists (select 1 from public.profiles where id = old.user_id and onboarding_completed)
  then
    perform public.shift_counted(
      old.user_id,
      (select id from public.pockets where user_id = old.user_id and kind = v_opening.fixed_source),
      'opening_balance', v_opening.occurred_on, v_opening.amount
    );
  end if;
  return old;
end;
$$;

-- ---------------------------------------------------------------------------
-- Borrar un gasto fijo
-- ---------------------------------------------------------------------------

-- Como antes, pero durante la configuración inicial lo separado se quita en vez de volver a la
-- cuenta: ahí la cuenta es solo lo disponible, y devolverlo lo contaba dos veces al rehacerlo.
create or replace function public.fixed_expense_pocket()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_pocket uuid;
  v_source record;
  v_balance bigint;
begin
  if tg_op = 'INSERT' then
    insert into public.pockets (user_id, kind, name, fixed_expense_id)
    values (new.user_id, 'fixed_expense', left(new.name, 40), new.id);
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.name is distinct from old.name then
      update public.pockets set name = left(new.name, 40) where fixed_expense_id = new.id;
    end if;
    return new;
  end if;

  -- Al borrar el gasto fijo, lo que quede en su bolsillo vuelve a la cuenta y el bolsillo se
  -- archiva: sus movimientos siguen en el historial. Sin sesión (Supabase borrando la cuenta
  -- entera) no hay nada que devolver.
  if (select auth.uid()) is null then
    return old;
  end if;
  select id into v_pocket from public.pockets where fixed_expense_id = old.id;
  if v_pocket is not null then
    if exists (
      select 1 from public.profiles where id = old.user_id and not onboarding_completed
    ) then
      delete from public.movements where pocket_id = v_pocket and origin = 'opening_balance';
    end if;
    for v_source in
      select id, kind from public.pockets
      where user_id = old.user_id and kind in ('account', 'cash')
    loop
      v_balance := public.fixed_pocket_funds(v_pocket, v_source.kind);
      if v_balance > 0 then
        insert into public.movements (user_id, kind, origin, amount, occurred_on, pocket_id, to_pocket_id, description)
        values (
          old.user_id, 'transfer', 'manual', v_balance,
          (select (now() at time zone time_zone)::date from public.profiles where id = old.user_id),
          v_pocket, v_source.id, 'Devuelto al borrar el gasto fijo'
        );
      end if;
    end loop;
    update public.pockets set archived_at = now() where id = v_pocket;
  end if;
  return old;
end;
$$;
