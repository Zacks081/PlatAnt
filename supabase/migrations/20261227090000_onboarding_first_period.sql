-- Configuración inicial nueva (ajustes finales).
--
-- La persona llega con plata que ya está en uso: dice cuánto tiene en el banco (todo, también
-- lo separado), cuánto tiene separado en cada bolsillo y para la tarjeta y las deudas, y cuándo
-- fue su último pago. Al terminar, la app abre la quincena de ese pago y desde el primer día se
-- ve cuánto puede gastar. En esa primera quincena manda lo que la persona dijo; desde el pago
-- siguiente, la app separa sola.

-- ---------------------------------------------------------------------------
-- Lo que se guarda mientras dura la configuración
-- ---------------------------------------------------------------------------

alter table public.profiles
  drop constraint profiles_onboarding_step_check,
  add constraint profiles_onboarding_step_check check (onboarding_step between 0 and 7),
  add column first_pay_on date,
  add column first_pay_amount integer
    check (first_pay_amount is null or first_pay_amount between 1 and 2000000000);

comment on column public.profiles.onboarding_step is 'Último paso terminado del recorrido inicial (0 a 7).';
comment on column public.profiles.first_pay_on is
  'Configuración inicial: cuándo llegó el último pago. Con él se abre la primera quincena.';
comment on column public.profiles.first_pay_amount is
  'Configuración inicial: de cuánto fue el último pago. Ya está dentro de lo que tiene en el banco.';

grant update (first_pay_on, first_pay_amount) on table public.profiles to authenticated;

alter table public.credit_cards
  add column opening_separated integer
    check (opening_separated is null or opening_separated between 0 and 2000000000);
alter table public.debts
  add column opening_separated integer
    check (opening_separated is null or opening_separated between 0 and 2000000000);

comment on column public.credit_cards.opening_separated is
  'Lo que la persona tenía separado para el pago al configurar la app. Manda en la primera quincena; vacío, la app calcula.';
comment on column public.debts.opening_separated is
  'Lo que la persona tenía separado para la cuota al configurar la app. Manda en la primera quincena; vacío, la app calcula.';

grant update (opening_separated, split) on table public.credit_cards to authenticated;
grant update (opening_separated) on table public.debts to authenticated;

alter table public.categories
  add column opening_budget integer
    check (opening_budget is null or opening_budget between 1 and 2000000000);

comment on column public.categories.opening_budget is
  'Configuración inicial: el presupuesto por quincena. Pasa a la primera quincena y se vacía.';

grant update (opening_budget) on table public.categories to authenticated;

-- ---------------------------------------------------------------------------
-- Lo que ya estaba separado en un bolsillo
-- ---------------------------------------------------------------------------

/*
 * Lo que la persona ya tenía separado en un bolsillo (gasto fijo o meta). Esa plata está en
 * la cuenta del banco, así que el saldo inicial de la cuenta baja lo mismo: el total que
 * escribió no cambia. Solo durante la configuración inicial.
 */
create function public.set_pocket_opening(p_pocket uuid, p_amount integer)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_profile public.profiles;
  v_kind public.pocket_kind;
  v_account uuid;
  v_old bigint;
  v_account_opening bigint;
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

  select id into v_account from public.pockets where user_id = v_user and kind = 'account';
  select coalesce(sum(amount), 0) into v_old
  from public.movements where pocket_id = p_pocket and origin = 'opening_balance';
  select coalesce(sum(case when kind = 'income' then amount else -amount end), 0)
  into v_account_opening
  from public.movements where pocket_id = v_account and origin = 'opening_balance';

  if v_account_opening - (p_amount - v_old) < 0 then
    raise exception 'Lo separado no puede ser más de lo que tienes en la cuenta'
      using errcode = 'PA402', detail = (v_account_opening + v_old)::text;
  end if;

  delete from public.movements where pocket_id = p_pocket and origin = 'opening_balance';
  if p_amount > 0 then
    insert into public.movements (user_id, kind, origin, amount, occurred_on, pocket_id, fixed_source)
    values (
      v_user, 'income', 'opening_balance', p_amount,
      (now() at time zone v_profile.time_zone)::date, p_pocket, 'account'
    );
  end if;
  perform public.set_opening_balance('account', (v_account_opening - (p_amount - v_old))::integer);
end;
$$;

revoke execute on function public.set_pocket_opening(uuid, integer) from public, anon;
grant execute on function public.set_pocket_opening(uuid, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- En la primera quincena, lo que ya estaba separado cuenta para lo de esa quincena
-- ---------------------------------------------------------------------------

create or replace function public.fund_fixed_pockets(p_period uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid;
  v_period public.pay_periods;
  v_source uuid;
  v_first boolean;
  r record;
  v_cap bigint;
  v_amount bigint;
begin
  select * into v_period from public.pay_periods where id = p_period;
  if v_period.id is null then
    return;
  end if;
  -- El dueño de la quincena (con sesión, siempre es el usuario mismo).
  v_user := v_period.user_id;
  perform pg_advisory_xact_lock(hashtext('pay:' || v_user::text));
  select pocket_id into v_source from public.movements where id = v_period.movement_id;
  -- La primera quincena de la configuración nueva: lo que el bolsillo ya tenía es parte de lo
  -- que esta quincena debía separar. (Con la pregunta vieja de «plata de antes», no.)
  v_first := not v_period.prior_covered and not exists (
    select 1 from public.pay_periods o
    where o.user_id = v_user and (o.pay_month, o.pay_slot) < (v_period.pay_month, v_period.pay_slot)
  );

  for r in
    select s.fixed_expense_id, sum(s.amount - s.prior_amount)::bigint as portion, p.id as pocket_id, f.amount as fixed_amount
    from public.set_asides s
    join public.pockets p on p.fixed_expense_id = s.fixed_expense_id
    join public.fixed_expenses f on f.id = s.fixed_expense_id
    where s.pay_period_id = p_period
      and s.paid_movement_id is null
      and not exists (
        select 1 from public.movements m
        where m.pay_period_id = p_period and m.origin = 'set_aside' and not m.fixed_prior and m.to_pocket_id = p.id
      )
    group by s.fixed_expense_id, p.id, f.amount
    order by min(s.due_on), s.fixed_expense_id
  loop
    select count(distinct due_on) * r.fixed_amount into v_cap
    from public.set_asides
    where fixed_expense_id = r.fixed_expense_id and paid_movement_id is null;
    v_amount := least(
      r.portion - case when v_first then public.pocket_balance(r.pocket_id) else 0 end,
      v_cap - public.pocket_balance(r.pocket_id),
      public.pocket_balance(v_source)
    );
    if v_amount > 0 then
      insert into public.movements (
        user_id, kind, origin, amount, occurred_on, pocket_id, to_pocket_id, pay_period_id
      )
      values (
        v_user, 'transfer', 'set_aside', v_amount, v_period.started_on, v_source, r.pocket_id, p_period
      );
    end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- «Empezar»: abre la quincena del último pago
-- ---------------------------------------------------------------------------

/*
 * Termina la configuración inicial y abre la quincena del último pago. Ese pago ya está dentro
 * de lo que la persona tiene en el banco, así que el saldo inicial de la cuenta baja lo mismo
 * (puede quedar en negativo si ya gastó parte) y todos los saldos iniciales quedan del día
 * anterior al pago. Los presupuestos que puso pasan a la quincena.
 */
create function public.finish_onboarding(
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

revoke execute on function public.finish_onboarding(date, smallint, date) from public, anon;
grant execute on function public.finish_onboarding(date, smallint, date) to authenticated;

/*
 * Las cifras que tendría la primera quincena si la persona tocara «Empezar» ahora: hace lo
 * mismo que finish_onboarding, lee las cifras y lo deshace todo. Así el resumen muestra
 * exactamente lo que va a ver en Inicio.
 */
create function public.preview_first_period(
  p_pay_month date,
  p_pay_slot smallint,
  p_expected_end_on date,
  p_today date
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_period uuid;
  v_result jsonb;
begin
  begin
    v_period := public.finish_onboarding(p_pay_month, p_pay_slot, p_expected_end_on);
    v_result := public.period_spending_inputs(v_period, p_today);
    -- Deshace todo lo de este bloque; lo leído queda en v_result.
    raise exception 'Vista previa' using errcode = 'PA499';
  exception when sqlstate 'PA499' then
    null;
  end;
  return v_result;
end;
$$;

revoke execute on function public.preview_first_period(date, smallint, date, date) from public, anon;
grant execute on function public.preview_first_period(date, smallint, date, date) to authenticated;

-- ---------------------------------------------------------------------------
-- Las palabras de la app: «separar», no «apartar»
-- ---------------------------------------------------------------------------

create or replace function public.move_fixed_pocket(
  p_fixed_expense uuid,
  p_amount integer,
  p_occurred_on date,
  p_into_pocket boolean,
  p_source public.pocket_kind default 'account'
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_pocket uuid;
  v_source uuid;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('pay:' || v_user::text));
  if p_amount is null or p_amount < 1 then
    raise exception 'El valor debe ser positivo' using errcode = 'check_violation';
  end if;
  if p_occurred_on > (select (now() at time zone time_zone)::date from public.profiles where id = v_user) then
    raise exception 'La fecha no puede ser después de hoy' using errcode = 'check_violation';
  end if;
  select id into v_pocket from public.pockets
  where fixed_expense_id = p_fixed_expense and archived_at is null;
  if v_pocket is null then
    raise exception 'No existe ese bolsillo' using errcode = 'no_data_found';
  end if;
  if p_source is null or p_source not in ('account', 'cash') then
    raise exception 'Elige cuenta o efectivo' using errcode = 'check_violation';
  end if;
  select id into v_source from public.pockets where user_id = v_user and kind = p_source;
  if (p_into_pocket and p_amount > public.pocket_balance(v_source))
    or (not p_into_pocket and p_amount > public.fixed_pocket_funds(v_pocket, p_source)) then
    raise exception 'El origen no tiene tanto disponible' using errcode = 'PA402';
  end if;

  insert into public.movements (user_id, kind, origin, amount, occurred_on, pocket_id, to_pocket_id, description)
  values (
    v_user, 'transfer', 'manual', p_amount, p_occurred_on,
    case when p_into_pocket then v_source else v_pocket end,
    case when p_into_pocket then v_pocket else v_source end,
    case when p_source = 'cash' and p_into_pocket then 'Separaste del efectivo'
         when p_source = 'cash' then 'Sacaste al efectivo' end
  )
  returning id into v_id;
  return v_id;
end;
$$;

update public.movements set description = 'Separaste del efectivo'
where origin = 'manual' and kind = 'transfer' and description = 'Apartaste del efectivo';
update public.movements set description = 'Sacaste al efectivo'
where origin = 'manual' and kind = 'transfer' and description = 'Liberaste en efectivo';
