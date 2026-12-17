-- Tarjeta de crédito, parte 2: gastos fijos que se pagan con la tarjeta y cuadre de la tarjeta.
-- El pago de la tarjeta es un traslado normal (de la cuenta o el efectivo a la tarjeta): no
-- necesita nada nuevo en la base de datos.

-- ---------------------------------------------------------------------------
-- Gastos fijos que se pagan con la tarjeta
-- ---------------------------------------------------------------------------

alter table public.fixed_expenses add column card_from date;

comment on column public.fixed_expenses.card_from is
  'Desde cuándo se paga con la tarjeta (cobro automático). Vacío: se paga desde su bolsillo.';

grant update (card_from) on table public.fixed_expenses to authenticated;

/*
 * Anota los cobros a la tarjeta de los gastos fijos que se pagan con ella, desde que se pasaron
 * a la tarjeta hasta hoy. Cada cobro son tres movimientos:
 * - la tarjeta pone la plata (traslado de la tarjeta a la cuenta): sube la deuda;
 * - si el bolsillo no alcanza, la cuenta lo completa, como al pagar desde un bolsillo;
 * - el gasto sale del bolsillo, igual que un pago normal, y marca pagado su vencimiento.
 * Así lo apartado deja el bolsillo y la cuota de la tarjeta lo toma, y la cuenta no cambia.
 * El gasto cuelga del traslado: si se borra el cobro, se borra todo.
 * No hace nada si ya está todo anotado. Devuelve cuántos cobros anotó.
 */
create function public.charge_card_fixed_expenses()
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_today date;
  v_card uuid;
  v_account uuid;
  r record;
  v_month date;
  v_due date;
  v_loan uuid;
  v_payment uuid;
  v_funds bigint;
  v_count integer := 0;
begin
  if v_user is null then
    return 0;
  end if;
  select id into v_card from public.pockets where user_id = v_user and kind = 'credit_card';
  select id into v_account from public.pockets where user_id = v_user and kind = 'account';
  if v_card is null or v_account is null then
    return 0;
  end if;
  select (now() at time zone time_zone)::date into v_today from public.profiles where id = v_user;

  perform pg_advisory_xact_lock(hashtext('pay:' || v_user::text));

  for r in
    select f.id, f.name, f.amount, f.due_day, f.category_id, f.card_from, p.id as pocket_id
    from public.fixed_expenses f
    join public.pockets p on p.fixed_expense_id = f.id and p.archived_at is null
    where f.user_id = v_user and f.active and f.card_from is not null and f.card_from <= v_today
  loop
    -- Como mucho los tres últimos meses, por si la app no se abrió en un tiempo.
    for v_month in
      select generate_series(
        greatest(date_trunc('month', r.card_from), date_trunc('month', v_today) - interval '2 months'),
        date_trunc('month', v_today),
        interval '1 month'
      )::date
    loop
      v_due := v_month + least(r.due_day - 1, (v_month + interval '1 month - 1 day')::date - v_month);
      continue when v_due < r.card_from or v_due > v_today;
      continue when exists (
        select 1 from public.movements where pocket_id = r.pocket_id and fixed_due_on = v_due
      );

      insert into public.movements (user_id, kind, origin, amount, occurred_on, pocket_id, to_pocket_id, description)
      values (v_user, 'transfer', 'manual', r.amount, v_due, v_card, v_account, r.name)
      returning id into v_loan;

      v_funds := public.fixed_pocket_funds(r.pocket_id, 'account');
      if v_funds < r.amount then
        insert into public.movements (user_id, kind, origin, amount, occurred_on, pocket_id, to_pocket_id, description)
        values (v_user, 'transfer', 'manual', r.amount - greatest(v_funds, 0), v_due, v_account, r.pocket_id, 'Para completar el pago');
      end if;

      insert into public.movements (
        user_id, kind, origin, amount, occurred_on, pocket_id, category_id, description,
        fixed_due_on, fixed_source, parent_id
      ) values (
        v_user, 'expense', 'manual', r.amount, v_due, r.pocket_id, r.category_id,
        left(r.name || ' con la tarjeta', 140), v_due, 'account', v_loan
      )
      returning id into v_payment;

      update public.set_asides
      set paid_movement_id = v_payment
      where fixed_expense_id = r.id and due_on = v_due;

      v_count := v_count + 1;
    end loop;
  end loop;
  return v_count;
end;
$$;

revoke execute on function public.charge_card_fixed_expenses() from public, anon;
grant execute on function public.charge_card_fixed_expenses() to authenticated;

-- ---------------------------------------------------------------------------
-- Cuadre de la tarjeta
-- ---------------------------------------------------------------------------

-- Ahora también se cuadra la tarjeta: su saldo es la deuda en negativo. Si el banco dice que
-- se debe más, la diferencia es un gasto en la tarjeta («intereses y cargos»); si dice que
-- menos, un ingreso en la tarjeta.
create or replace function public.reconcile_pocket(
  p_kind public.pocket_kind,
  p_expected bigint,
  p_actual integer
)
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
  if p_kind not in ('account', 'cash', 'credit_card') then
    raise exception 'Solo se cuadran la cuenta, el efectivo y la tarjeta' using errcode = 'check_violation';
  end if;
  if p_actual is null or (p_actual < 0 and p_kind <> 'credit_card') then
    raise exception 'El saldo real no puede ser negativo' using errcode = 'check_violation';
  end if;
  if p_kind = 'credit_card' and p_actual > 0 then
    raise exception 'La deuda no puede ser negativa' using errcode = 'check_violation';
  end if;

  select id into v_pocket from public.pockets where user_id = v_user and kind = p_kind;
  if v_pocket is null then
    raise exception 'No existe ese bolsillo' using errcode = 'no_data_found';
  end if;

  -- Comparte el bloqueo con las operaciones que mueven o consumen reservas.
  perform pg_advisory_xact_lock(hashtext('pay:' || v_user::text));

  v_balance := case
    when p_kind = 'credit_card' then public.pocket_balance(v_pocket)
    else public.reconciliation_balance(p_kind)
  end;
  if v_balance is distinct from p_expected then
    raise exception 'El saldo cambió mientras cuadrabas' using errcode = 'PA409';
  end if;

  v_difference := p_actual - v_balance;
  if v_difference = 0 then
    return 0;
  end if;

  select (now() at time zone time_zone)::date into v_today
  from public.profiles where id = v_user;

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

-- ---------------------------------------------------------------------------
-- Los planes mensuales pasan a ser gastos fijos que se pagan con la tarjeta
-- ---------------------------------------------------------------------------

-- Se cobran el día de corte (así caen en el pago siguiente, como se calculaban antes) y se
-- reparten entre quincenas como la tarjeta. El cobro automático empieza hoy. Cada usuario se
-- convierte con su propia sesión, para que sus apartados se ajusten igual que al guardar a mano.
do $$
declare
  r record;
begin
  for r in
    select
      p.id,
      p.user_id,
      p.name,
      p.principal,
      c.statement_day,
      c.split,
      (now() at time zone pr.time_zone)::date as today,
      coalesce(
        (select id from public.categories
          where user_id = p.user_id and kind = 'expense' and name = 'Entretenimiento'),
        (select id from public.categories
          where user_id = p.user_id and kind = 'expense' and name = 'Otros')
      ) as category_id
    from public.installment_plans p
    join public.credit_cards c on c.id = p.credit_card_id
    join public.profiles pr on pr.id = p.user_id
    where p.kind = 'subscription'
  loop
    continue when r.category_id is null;
    perform set_config(
      'request.jwt.claims',
      json_build_object('sub', r.user_id, 'role', 'authenticated')::text,
      true
    );
    insert into public.fixed_expenses (user_id, name, amount, due_day, category_id, split, card_from)
    values (r.user_id, r.name, r.principal, r.statement_day, r.category_id, r.split, r.today);
    delete from public.installment_plans where id = r.id;
  end loop;
  perform set_config('request.jwt.claims', '', true);
end;
$$;
