-- Deudas que no pasan por la tarjeta (issue 9).
--
-- Cada deuda tiene su bolsillo, como la tarjeta: su saldo en negativo es lo que se debe. Al
-- registrarla, la deuda entra como saldo inicial del bolsillo. Pagarla es un traslado de la
-- cuenta o el efectivo a su bolsillo: no es un gasto. Los intereses que cubre cada pago los
-- anota la app como gasto en el bolsillo (con la tasa de la deuda), así que la deuda baja solo
-- por el capital. Si no cuadra con el banco, se cuadra la deuda.

-- ---------------------------------------------------------------------------
-- Tasa opcional
-- ---------------------------------------------------------------------------

alter table public.debts
  add column monthly_rate numeric(5, 2)
    check (monthly_rate is null or (monthly_rate > 0 and monthly_rate <= 20));

comment on column public.debts.monthly_rate is
  'Interés mensual en porcentaje. Vacío: no cobra intereses (o no se conocen) y todo el pago es capital.';

grant update (monthly_rate) on table public.debts to authenticated;

-- ---------------------------------------------------------------------------
-- Un bolsillo por deuda (y, en la parte 2, por meta)
-- ---------------------------------------------------------------------------

alter table public.pockets
  add column debt_id uuid,
  add constraint pockets_debt_fkey
    foreign key (user_id, debt_id) references public.debts (user_id, id) on delete cascade,
  add constraint pockets_debt_kind check ((kind = 'debt') = (debt_id is not null));

comment on column public.pockets.debt_id is 'La deuda de este bolsillo. Se borra con ella.';

-- Cuenta, efectivo y tarjeta siguen siendo uno de cada uno; los demás, uno por cosa.
drop index public.pockets_one_per_kind;
create unique index pockets_one_per_kind on public.pockets (user_id, kind)
  where kind in ('account', 'cash', 'credit_card');
create unique index pockets_one_per_debt on public.pockets (debt_id) where debt_id is not null;

-- Las funciones que crean la cuenta, el efectivo y la tarjeta, iguales que antes pero con el
-- índice nuevo.
create or replace function public.seed_user_defaults(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.pockets (user_id, kind, name)
  values (p_user_id, 'account', 'Cuenta'), (p_user_id, 'cash', 'Efectivo')
  on conflict (user_id, kind) where kind in ('account', 'cash', 'credit_card') do nothing;

  insert into public.categories (user_id, kind, name, icon)
  select p_user_id, c.kind, c.name, c.icon
  from (
    values
      ('expense'::public.category_kind, 'Comida', 'comida'),
      ('expense', 'Transporte', 'transporte'),
      ('expense', 'Vivienda', 'vivienda'),
      ('expense', 'Servicios', 'servicios'),
      ('expense', 'Salud', 'salud'),
      ('expense', 'Educación', 'educacion'),
      ('expense', 'Entretenimiento', 'entretenimiento'),
      ('expense', 'Deudas', 'deudas'),
      ('expense', 'Ahorro', 'ahorro'),
      ('expense', 'Comisiones y cargos', 'comisiones'),
      ('expense', 'Otros', 'otros'),
      ('income', 'Salario', 'salario'),
      ('income', 'Otros ingresos', 'ingresos')
  ) as c (kind, name, icon)
  on conflict (user_id, kind, name) do nothing;

  -- Si el usuario ya tenía una categoría con ese nombre, esa pasa a ser la del sistema.
  update public.categories
  set is_system = true, archived_at = null
  where user_id = p_user_id and kind = 'expense' and name = 'Comisiones y cargos';
end;
$$;

create or replace function public.save_credit_card(
  p_statement_day smallint,
  p_payment_day smallint,
  p_monthly_rate numeric,
  p_rate_is_estimated boolean,
  p_debt integer
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_pocket uuid;
  v_card uuid;
begin
  insert into public.pockets (user_id, kind, name)
  values (v_user, 'credit_card', 'Tarjeta de crédito')
  on conflict (user_id, kind) where kind in ('account', 'cash', 'credit_card') do nothing;

  select id into v_pocket from public.pockets where user_id = v_user and kind = 'credit_card';

  select id into v_card from public.credit_cards where user_id = v_user;
  if v_card is null then
    insert into public.credit_cards (user_id, pocket_id, statement_day, payment_day, monthly_rate, rate_is_estimated)
    values (v_user, v_pocket, p_statement_day, p_payment_day, p_monthly_rate, p_rate_is_estimated)
    returning id into v_card;
  else
    update public.credit_cards
    set statement_day = p_statement_day,
        payment_day = p_payment_day,
        monthly_rate = p_monthly_rate,
        rate_is_estimated = p_rate_is_estimated
    where id = v_card;
  end if;

  perform public.set_opening_balance('credit_card', p_debt);
  return v_card;
end;
$$;

/*
 * El bolsillo de cada deuda:
 * - al crearla, su bolsillo y su saldo inicial (lo que se debe ese día);
 * - al cambiar su nombre o lo que se debía, el bolsillo y el saldo inicial;
 * - al borrarla, los pagos quedan como gastos normales de la cuenta o el efectivo (para que sus
 *   saldos no cambien) y lo demás se borra con el bolsillo.
 * Corre como dueña de la base porque cambia movimientos que el usuario no puede editar a mano
 * (el saldo inicial y el tipo de los pagos); solo toca filas de la deuda que se está cambiando.
 */
create function public.debt_pocket()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pocket uuid;
  v_category uuid;
begin
  if tg_op = 'INSERT' then
    insert into public.pockets (user_id, kind, name, debt_id)
    values (new.user_id, 'debt', left(new.name, 40), new.id)
    returning id into v_pocket;
    insert into public.movements (user_id, kind, origin, amount, occurred_on, pocket_id)
    select new.user_id, 'expense', 'opening_balance', new.original_amount,
      (new.created_at at time zone p.time_zone)::date, v_pocket
    from public.profiles p where p.id = new.user_id;
    return new;
  end if;

  select id into v_pocket from public.pockets where debt_id = coalesce(new.id, old.id);

  if tg_op = 'UPDATE' then
    if new.name is distinct from old.name then
      update public.pockets set name = left(new.name, 40) where id = v_pocket;
    end if;
    if new.original_amount is distinct from old.original_amount then
      update public.movements set amount = new.original_amount
      where pocket_id = v_pocket and origin = 'opening_balance';
    end if;
    return new;
  end if;

  if v_pocket is not null then
    select id into v_category from public.categories
    where user_id = old.user_id and kind = 'expense' and name in ('Deudas', 'Otros')
    order by name = 'Deudas' desc
    limit 1;
    update public.movements
    set kind = 'expense', to_pocket_id = null, category_id = v_category,
        description = coalesce(description, left('Pago de ' || old.name, 140))
    where to_pocket_id = v_pocket;
    delete from public.movements where pocket_id = v_pocket;
  end if;
  return old;
end;
$$;

create trigger debts_pocket_insert after insert on public.debts
  for each row execute function public.debt_pocket();
create trigger debts_pocket_update after update of name, original_amount on public.debts
  for each row execute function public.debt_pocket();
create trigger debts_pocket_delete before delete on public.debts
  for each row execute function public.debt_pocket();

-- Las deudas que ya existían: su bolsillo y su saldo inicial, desde el día en que se crearon.
with created as (
  insert into public.pockets (user_id, kind, name, debt_id)
  select d.user_id, 'debt', left(d.name, 40), d.id from public.debts d
  returning id, user_id, debt_id
)
insert into public.movements (user_id, kind, origin, amount, occurred_on, pocket_id)
select c.user_id, 'expense', 'opening_balance', d.original_amount,
  (d.created_at at time zone p.time_zone)::date, c.id
from created c
join public.debts d on d.id = c.debt_id
join public.profiles p on p.id = c.user_id;

-- ---------------------------------------------------------------------------
-- Cuadre de una deuda
-- ---------------------------------------------------------------------------

-- Igual que el cuadre de la tarjeta: p_actual es la deuda real en negativo. Más deuda queda
-- como gasto en la deuda («Intereses y cargos»); menos, como ingreso («Ajuste a favor»).
create function public.reconcile_debt(p_debt uuid, p_expected bigint, p_actual integer)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_pocket uuid;
  v_balance bigint;
  v_difference bigint;
  v_today date;
begin
  if p_actual is null or p_actual > 0 then
    raise exception 'La deuda no puede ser negativa' using errcode = 'check_violation';
  end if;

  select id into v_pocket from public.pockets where user_id = v_user and debt_id = p_debt;
  if v_pocket is null then
    raise exception 'No existe esa deuda' using errcode = 'no_data_found';
  end if;

  perform pg_advisory_xact_lock(hashtext('pay:' || v_user::text));

  v_balance := public.pocket_balance(v_pocket);
  if v_balance is distinct from p_expected then
    raise exception 'El saldo cambió mientras cuadrabas' using errcode = 'PA409';
  end if;

  v_difference := p_actual - v_balance;
  if v_difference = 0 then
    return 0;
  end if;

  select (now() at time zone time_zone)::date into v_today from public.profiles where id = v_user;

  insert into public.movements (user_id, kind, origin, amount, occurred_on, pocket_id)
  values (
    v_user,
    case when v_difference < 0 then 'expense' else 'income' end::public.movement_kind,
    'reconciliation',
    abs(v_difference),
    v_today,
    v_pocket
  );
  return v_difference;
end;
$$;

revoke execute on function public.reconcile_debt(uuid, bigint, integer) from public, anon;
grant execute on function public.reconcile_debt(uuid, bigint, integer) to authenticated;
