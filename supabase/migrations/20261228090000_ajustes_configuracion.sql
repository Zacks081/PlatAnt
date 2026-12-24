-- Ajustes a la configuración inicial.
--
-- «¿Cuánto tienes hoy?» pide solo lo disponible en la cuenta: lo separado para gastos fijos,
-- metas, la tarjeta y las deudas se suma aparte, no sale de ahí.

/*
 * Lo que ya estaba separado para un gasto fijo o una meta: su saldo inicial. Ya no se descuenta
 * de la cuenta, porque la cuenta es solo lo disponible.
 */
create or replace function public.set_pocket_opening(p_pocket uuid, p_amount integer)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_profile public.profiles;
  v_kind public.pocket_kind;
begin
  if p_amount is null or p_amount < 0 or p_amount > 2000000000 then
    raise exception 'El valor no es válido' using errcode = 'check_violation';
  end if;
  select * into v_profile from public.profiles where id = v_user;
  if v_profile.id is null or v_profile.onboarding_completed then
    raise exception 'Lo separado de antes solo se pone en la configuración inicial'
      using errcode = 'PA403';
  end if;
  select kind into v_kind from public.pockets where id = p_pocket and user_id = v_user;
  if v_kind is null or v_kind not in ('fixed_expense', 'goal') then
    raise exception 'No existe ese bolsillo' using errcode = 'no_data_found';
  end if;

  perform pg_advisory_xact_lock(hashtext('pay:' || v_user::text));

  delete from public.movements where pocket_id = p_pocket and origin = 'opening_balance';
  if p_amount > 0 then
    insert into public.movements (user_id, kind, origin, amount, occurred_on, pocket_id, fixed_source)
    values (
      v_user, 'income', 'opening_balance', p_amount,
      (now() at time zone v_profile.time_zone)::date, p_pocket, 'account'
    );
  end if;
end;
$$;

/*
 * «Empezar»: como antes, pero lo separado para la tarjeta y las deudas se suma a la cuenta,
 * donde la app lo reserva.
 */
create or replace function public.finish_onboarding(
  p_pay_month date,
  p_pay_slot smallint,
  p_expected_end_on date
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_profile public.profiles;
  v_account uuid;
  v_opening bigint;
  v_period uuid;
begin
  perform pg_advisory_xact_lock(hashtext('pay:' || v_user::text));

  select * into v_profile from public.profiles where id = v_user;
  if v_profile.id is null then
    raise exception 'No hay perfil' using errcode = 'no_data_found';
  end if;
  if v_profile.onboarding_completed then
    raise exception 'Ya terminaste la configuración' using errcode = 'PA409';
  end if;
  if v_profile.onboarding_step < 7 then
    raise exception 'Faltan pasos de la configuración' using errcode = 'check_violation';
  end if;
  if v_profile.first_pay_on is null or v_profile.first_pay_amount is null then
    raise exception 'Falta tu último pago' using errcode = 'check_violation';
  end if;

  select id into v_account from public.pockets where user_id = v_user and kind = 'account';
  select coalesce(sum(case when kind = 'income' then amount else -amount end), 0) - v_profile.first_pay_amount
  into v_opening
  from public.movements where pocket_id = v_account and origin = 'opening_balance';
  -- Lo separado para la tarjeta y las deudas no tiene bolsillo: queda en la cuenta, reservado.
  v_opening := v_opening
    + coalesce((select sum(opening_separated) from public.credit_cards where user_id = v_user), 0)
    + coalesce((select sum(opening_separated) from public.debts where user_id = v_user), 0);

  -- Los saldos iniciales de la cuenta, el efectivo y los bolsillos quedan antes del pago.
  update public.movements m
  set occurred_on = v_profile.first_pay_on - 1
  from public.pockets p
  where p.id = m.pocket_id
    and m.user_id = v_user
    and m.origin = 'opening_balance'
    and p.kind in ('cash', 'fixed_expense', 'goal');

  delete from public.movements where pocket_id = v_account and origin = 'opening_balance';
  if v_opening <> 0 then
    insert into public.movements (user_id, kind, origin, amount, occurred_on, pocket_id)
    values (
      v_user,
      case when v_opening > 0 then 'income' else 'expense' end::public.movement_kind,
      'opening_balance',
      abs(v_opening),
      v_profile.first_pay_on - 1,
      v_account
    );
  end if;

  v_period := public.open_pay_period(
    v_profile.first_pay_amount,
    v_profile.first_pay_on,
    p_pay_month,
    p_pay_slot,
    p_expected_end_on
  );

  insert into public.period_budgets (user_id, pay_period_id, category_id, amount)
  select v_user, v_period, c.id, c.opening_budget
  from public.categories c
  where c.user_id = v_user and c.kind = 'expense' and c.archived_at is null
    and c.opening_budget is not null
  on conflict (pay_period_id, category_id) do nothing;
  update public.categories set opening_budget = null
  where user_id = v_user and opening_budget is not null;

  update public.profiles
  set onboarding_completed = true, first_pay_on = null, first_pay_amount = null
  where id = v_user;

  return v_period;
end;
$$;

-- ---------------------------------------------------------------------------
-- Los gastos fijos no tienen categoría: su plata se separa en su bolsillo y su pago no cuenta
-- en ninguna categoría. La columna queda (la usan las funciones que pagan el gasto), siempre vacía.

alter table public.fixed_expenses alter column category_id drop not null;

update public.fixed_expenses set category_id = null where category_id is not null;

alter table public.fixed_expenses
  add constraint fixed_expenses_no_category check (category_id is null);

-- Un gasto registrado lleva categoría, menos el pago de un gasto fijo (el que tiene vencimiento).
alter table public.movements drop constraint movements_manual_has_category;
alter table public.movements
  add constraint movements_manual_has_category
  check (origin <> 'manual' or kind = 'transfer' or category_id is not null or fixed_due_on is not null);

-- Los pagos que ya se hicieron desde el bolsillo de un gasto fijo tampoco llevan categoría.
update public.movements m
set category_id = null
from public.pockets p
where p.id = m.pocket_id
  and p.kind = 'fixed_expense'
  and m.kind = 'expense'
  and m.category_id is not null;
