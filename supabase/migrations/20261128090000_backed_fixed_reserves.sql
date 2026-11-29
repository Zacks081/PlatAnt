-- Reservas virtuales respaldadas por cuenta o efectivo.
alter table public.movements
  add column fixed_source public.pocket_kind not null default 'account'
    check (fixed_source in ('account', 'cash')),
  add column fixed_prior boolean not null default false,
  add column fixed_due_on date;

-- Los pagos existentes vinculados a un plan conservan su vencimiento.
update public.movements m
set fixed_due_on = paid.due_on
from (
  select paid_movement_id, min(due_on) as due_on
  from public.set_asides
  where paid_movement_id is not null
  group by paid_movement_id
) paid
where m.id = paid.paid_movement_id;

-- Los pagos antiguos sin apartado se identificaban por el mes de su registro.
with legacy as (
  select distinct on (m.pocket_id, date_trunc('month', m.occurred_on))
    m.id,
    date_trunc('month', m.occurred_on)::date + least(f.due_day - 1,
      (date_trunc('month', m.occurred_on) + interval '1 month - 1 day')::date
        - date_trunc('month', m.occurred_on)::date) as due_on
  from public.movements m
  join public.pockets p on p.id = m.pocket_id
  join public.fixed_expenses f on f.id = p.fixed_expense_id
  where m.kind = 'expense' and m.fixed_due_on is null
    and not exists (
      select 1 from public.movements paid
      where paid.pocket_id = m.pocket_id
        and paid.fixed_due_on >= date_trunc('month', m.occurred_on)::date
        and paid.fixed_due_on < (date_trunc('month', m.occurred_on) + interval '1 month')::date
    )
  order by m.pocket_id, date_trunc('month', m.occurred_on), m.created_at, m.id
)
update public.movements m set fixed_due_on = legacy.due_on from legacy where m.id = legacy.id;

create unique index movements_one_fixed_payment_per_due
  on public.movements (pocket_id, fixed_due_on) where fixed_due_on is not null;

drop index public.movements_one_set_aside_per_period;
create unique index movements_one_set_aside_per_period
  on public.movements (pay_period_id, to_pocket_id, fixed_prior) where origin = 'set_aside';

-- En los traslados manda el origen o destino. Los saldos iniciales y los gastos llevan el
-- medio físico explícito. Las reservas anteriores a esta migración pertenecían a la cuenta.
create function public.fixed_pocket_funds(p_pocket uuid, p_kind public.pocket_kind)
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
  where p.id = p_pocket and p.kind = 'fixed_expense';
$$;

create function public.reconciliation_balance(p_kind public.pocket_kind)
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
    and p.kind in (p_kind, 'fixed_expense');
$$;

revoke execute on function public.fixed_pocket_funds(uuid, public.pocket_kind) from public, anon;
revoke execute on function public.reconciliation_balance(public.pocket_kind) from public, anon;
grant execute on function public.fixed_pocket_funds(uuid, public.pocket_kind) to authenticated;
grant execute on function public.reconciliation_balance(public.pocket_kind) to authenticated;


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
  if p_kind not in ('account', 'cash') then
    raise exception 'Solo se cuadran la cuenta y el efectivo' using errcode = 'check_violation';
  end if;
  if p_actual is null or p_actual < 0 then
    raise exception 'El saldo real no puede ser negativo' using errcode = 'check_violation';
  end if;

  select id into v_pocket from public.pockets where user_id = v_user and kind = p_kind;
  if v_pocket is null then
    raise exception 'No existe ese bolsillo' using errcode = 'no_data_found';
  end if;

  -- Comparte el bloqueo con las operaciones que mueven o consumen reservas.
  perform pg_advisory_xact_lock(hashtext('pay:' || v_user::text));

  v_balance := public.reconciliation_balance(p_kind);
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

create or replace function public.fixed_set_aside_targets(p_period uuid)
returns table (fixed_expense_id uuid, due_on date, amount integer, paid boolean, prior_amount integer)
language sql
stable
security invoker
set search_path = ''
as $$
  with period as (
    select
      p.id,
      p.user_id,
      p.pay_month,
      p.started_on,
      p.prior_covered,
      p.created_at,
      public.pay_instance_key(p.pay_month, p.pay_slot) as key,
      -- El pago de la quincena anterior; si no hay, el pago justo antes de este.
      coalesce(
        (
          select max(public.pay_instance_key(o.pay_month, o.pay_slot))
          from public.pay_periods o
          where o.user_id = p.user_id
            and public.pay_instance_key(o.pay_month, o.pay_slot)
              < public.pay_instance_key(p.pay_month, p.pay_slot)
        ),
        public.pay_instance_key(p.pay_month, p.pay_slot) - 1
      ) as previous_key,
      pr.pay_frequency,
      pr.pay_days,
      pr.time_zone
    from public.pay_periods p
    join public.profiles pr on pr.id = p.user_id
    where p.id = p_period
  ),
  -- Qué parte de cada gasto fijo sale de cada pago del mes.
  portions as (
    select
      f.id,
      f.due_day,
      (f.created_at at time zone period.time_zone)::date as created_on,
      f.created_at <= period.created_at as existed,
      s.slot,
      period.pay_days[s.slot] as pay_day,
      s.amount
    from period
    join public.fixed_expenses f on f.user_id = period.user_id and f.active
    cross join lateral (
      values
        (1::smallint, case
          when period.pay_frequency = 'monthly' or f.split = 'first' then f.amount
          when f.split = 'half' then f.amount / 2
          else 0
        end),
        (2::smallint, case
          when period.pay_frequency = 'monthly' then 0
          when f.split = 'second' then f.amount
          when f.split = 'half' then f.amount - f.amount / 2
          else 0
        end)
    ) as s (slot, amount)
    where s.amount > 0
  ),
  -- Los vencimientos del mes anterior, el de la quincena y el siguiente, con el pago que
  -- cubre cada parte.
  occurrences as (
    select
      pt.id,
      pt.amount,
      pt.created_on,
      pt.existed,
      make_date(
        extract(year from m.month)::integer,
        extract(month from m.month)::integer,
        least(pt.due_day, extract(day from (m.month + interval '1 month - 1 day'))::integer)
      ) as due_on,
      public.pay_instance_key(
        (case when pt.due_day >= pt.pay_day then m.month else m.month - interval '1 month' end)::date,
        pt.slot
      ) as covering
    from portions pt
    cross join period
    cross join lateral (
      select (period.pay_month + make_interval(months => k))::date as month
      from generate_series(-1, 1) as k
    ) as m
  ),
  required as (
    select
      o.id,
      o.due_on,
      sum(o.amount)::integer as amount,
      coalesce(sum(o.amount) filter (
        where period.prior_covered and o.existed and o.covering <= period.previous_key
      ), 0)::integer as prior
    from occurrences o
    cross join period
    where o.covering <= period.key
      and o.due_on >= o.created_on
      and (o.covering > period.previous_key or o.due_on >= period.started_on)
    group by o.id, o.due_on
  ),
  targets as (
    select
      r.id,
      r.due_on,
      r.prior,
      (r.amount - coalesce((
        select sum(s.amount)
        from public.set_asides s
        where s.fixed_expense_id = r.id and s.due_on = r.due_on and s.pay_period_id <> p_period
      ), 0))::integer as amount
    from required r
  )
  select
    t.id,
    t.due_on,
    t.amount,
    exists (
      select 1
      from public.set_asides s
      where s.fixed_expense_id = t.id and s.due_on = t.due_on and s.paid_movement_id is not null
    ) or exists (
      select 1 from public.movements m
      join public.pockets p on p.id = m.pocket_id
      where p.fixed_expense_id = t.id and m.fixed_due_on = t.due_on
    ),
    greatest(0, least(t.prior, t.amount))::integer
  from targets t;
$$;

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
    v_amount := least(r.portion, v_cap - public.pocket_balance(r.pocket_id), public.pocket_balance(v_source));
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

drop function public.open_pay_period(integer, date, date, smallint, date, public.pocket_kind, boolean, boolean);

create function public.open_pay_period(
  p_amount integer,
  p_received_on date,
  p_pay_month date,
  p_pay_slot smallint,
  p_expected_end_on date,
  p_pocket_kind public.pocket_kind default 'account',
  p_prior_covered boolean default false,
  p_ask_prior boolean default false,
  p_prior_source public.pocket_kind default 'account',
  p_prior_in_balance boolean default false
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_profile public.profiles;
  v_last public.pay_periods;
  v_pocket uuid;
  v_category uuid;
  v_movement uuid;
  v_period uuid;
  v_prior integer;
  v_prior_pocket uuid;
  v_prior_available bigint;
  r record;
begin
  perform pg_advisory_xact_lock(hashtext('pay:' || v_user::text));

  select * into v_profile from public.profiles where id = v_user;
  if v_profile.id is null then
    raise exception 'No hay perfil' using errcode = 'no_data_found';
  end if;
  if p_amount is null or p_amount < 1 then
    raise exception 'El valor debe ser positivo' using errcode = 'check_violation';
  end if;
  if p_pocket_kind is null or p_pocket_kind not in ('account', 'cash') then
    raise exception 'El pago entra a la cuenta o al efectivo' using errcode = 'check_violation';
  end if;
  if p_pay_slot is null or p_pay_slot > cardinality(v_profile.pay_days) then
    raise exception 'Ese pago no existe con tus días de pago' using errcode = 'check_violation';
  end if;
  if p_received_on > (now() at time zone v_profile.time_zone)::date then
    raise exception 'La fecha no puede ser después de hoy' using errcode = 'check_violation';
  end if;

  v_last := public.latest_pay_period();
  if v_last.id is not null then
    if public.pay_instance_key(p_pay_month, p_pay_slot)
      <= public.pay_instance_key(v_last.pay_month, v_last.pay_slot) then
      raise exception 'Ese pago ya está registrado' using errcode = 'PA409';
    end if;
    if p_received_on < v_last.started_on then
      raise exception 'La fecha va antes de la quincena anterior' using errcode = 'check_violation';
    end if;
  end if;

  select id into v_pocket from public.pockets where user_id = v_user and kind = p_pocket_kind;
  -- El pago entra como «Salario»; si ya no existe con ese nombre, como «Otros ingresos».
  select id into v_category
  from public.categories
  where user_id = v_user and kind = 'income'
  order by (name = 'Salario') desc, (name = 'Otros ingresos') desc, created_at
  limit 1;

  insert into public.movements (user_id, kind, origin, amount, occurred_on, pocket_id, category_id)
  values (v_user, 'income', 'payday', p_amount, p_received_on, v_pocket, v_category)
  returning id into v_movement;

  insert into public.pay_periods (
    user_id, pay_month, pay_slot, started_on, amount_received, expected_end_on, movement_id,
    prior_covered
  )
  values (
    v_user, p_pay_month, p_pay_slot, p_received_on, p_amount, p_expected_end_on, v_movement,
    -- Solo la primera quincena puede tener plata «de antes».
    v_last.id is null and (p_prior_covered or p_ask_prior)
  )
  returning id into v_period;

  perform public.sync_set_asides();

  if p_ask_prior and v_last.id is null then
    select coalesce(sum(prior_amount), 0) into v_prior
    from public.set_asides
    where pay_period_id = v_period;
    if v_prior > 0 then
      -- Deshace todo lo de arriba: la app pregunta y vuelve a llamar con la respuesta.
      raise exception 'Hay plata que les tocaba a pagos anteriores' using
        errcode = 'PA428', detail = v_prior::text;
    end if;
    -- No había nada «de antes»: no se preguntó, así que no queda marcado.
    update public.pay_periods set prior_covered = false where id = v_period;
  end if;

  if v_last.id is null and p_prior_covered then
    if p_prior_source is null or p_prior_source not in ('account', 'cash') then
      raise exception 'Indica dónde guardaste la reserva' using errcode = 'check_violation';
    end if;
    select id into v_prior_pocket from public.pockets
    where user_id = v_user and kind = p_prior_source;
    v_prior_available := greatest(0, public.pocket_balance(v_prior_pocket));

    for r in
      select p.id, sum(s.prior_amount)::integer as amount
      from public.set_asides s
      join public.pockets p on p.fixed_expense_id = s.fixed_expense_id
      where s.pay_period_id = v_period and s.prior_amount > 0
      group by p.id
      order by min(s.due_on), p.id
    loop
      v_prior := case when p_prior_in_balance then least(r.amount, v_prior_available) else r.amount end;
      if v_prior > 0 and p_prior_in_balance then
        insert into public.movements (
          user_id, kind, origin, amount, occurred_on, pocket_id, to_pocket_id, pay_period_id, fixed_prior
        ) values (v_user, 'transfer', 'set_aside', v_prior, p_received_on, v_prior_pocket, r.id, v_period, true);
        v_prior_available := v_prior_available - v_prior;
      elsif v_prior > 0 then
        insert into public.movements (
          user_id, kind, origin, amount, occurred_on, pocket_id, pay_period_id, fixed_source
        ) values (v_user, 'income', 'opening_balance', v_prior, p_received_on, r.id, v_period, p_prior_source)
        on conflict (pocket_id) where origin = 'opening_balance' do nothing;
      end if;
    end loop;
  end if;

  return v_period;
end;
$$;

revoke execute on function public.open_pay_period(integer, date, date, smallint, date, public.pocket_kind, boolean, boolean, public.pocket_kind, boolean) from public, anon;
grant execute on function public.open_pay_period(integer, date, date, smallint, date, public.pocket_kind, boolean, boolean, public.pocket_kind, boolean) to authenticated;

drop function public.move_fixed_pocket(uuid, integer, date, boolean);

create function public.move_fixed_pocket(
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
    case when p_source = 'cash' and p_into_pocket then 'Apartaste del efectivo'
         when p_source = 'cash' then 'Liberaste en efectivo' end
  )
  returning id into v_id;
  return v_id;
end;
$$;

revoke execute on function public.move_fixed_pocket(uuid, integer, date, boolean, public.pocket_kind) from public, anon;
grant execute on function public.move_fixed_pocket(uuid, integer, date, boolean, public.pocket_kind) to authenticated;

drop function public.pay_fixed_expense(uuid, integer, date, boolean);

create function public.pay_fixed_expense(
  p_fixed_expense uuid,
  p_amount integer,
  p_occurred_on date,
  p_cover_from_account boolean default false,
  p_due_on date default null,
  p_source public.pocket_kind default 'account'
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_fixed public.fixed_expenses;
  v_pocket uuid;
  v_source uuid;
  v_balance bigint;
  v_movement uuid;
  v_due date;
  v_month date;
  v_missing bigint;
begin
  perform pg_advisory_xact_lock(hashtext('pay:' || v_user::text));
  if p_amount is null or p_amount < 1 then
    raise exception 'El valor debe ser positivo' using errcode = 'check_violation';
  end if;
  if p_occurred_on > (select (now() at time zone time_zone)::date from public.profiles where id = v_user) then
    raise exception 'La fecha no puede ser después de hoy' using errcode = 'check_violation';
  end if;
  select * into v_fixed from public.fixed_expenses where id = p_fixed_expense;
  select id into v_pocket from public.pockets where fixed_expense_id = p_fixed_expense;
  if v_fixed.id is null or v_pocket is null then
    raise exception 'No existe ese gasto fijo' using errcode = 'no_data_found';
  end if;

  if p_source is null or p_source not in ('account', 'cash') then
    raise exception 'Elige cuenta o efectivo' using errcode = 'check_violation';
  end if;
  v_month := date_trunc('month', coalesce(p_due_on, p_occurred_on))::date;
  v_due := v_month + least(v_fixed.due_day - 1,
    (v_month + interval '1 month - 1 day')::date - v_month);

  if p_due_on is null then
    -- Clientes anteriores enviaban solo fecha e importe. Un reenvío no debe saltar
    -- silenciosamente al próximo vencimiento después de pagar el primero.
    if exists (
      select 1 from public.movements
      where pocket_id = v_pocket and fixed_due_on is not null
        and occurred_on = p_occurred_on and amount = p_amount and fixed_source = p_source
    ) then
      raise exception 'Ese pago ya está registrado; indica otro vencimiento' using errcode = 'PA409';
    end if;
    select coalesce(min(due_on), v_due) into v_due from public.set_asides
    where fixed_expense_id = p_fixed_expense and paid_movement_id is null;
  elsif p_due_on <> v_due and not exists (
    select 1 from public.set_asides where fixed_expense_id = p_fixed_expense and due_on = p_due_on
  ) then
    raise exception 'El vencimiento no corresponde a este gasto' using errcode = 'check_violation';
  else
    v_due := p_due_on;
  end if;
  if exists (
    select 1 from public.movements where pocket_id = v_pocket and fixed_due_on = v_due
  ) or exists (
    select 1 from public.set_asides
    where fixed_expense_id = p_fixed_expense and due_on = v_due and paid_movement_id is not null
  ) then
    raise exception 'Ese vencimiento ya está pagado' using errcode = 'PA409';
  end if;

  if p_amount > public.reconciliation_balance(p_source) then
    raise exception 'No hay fondos para ese pago' using errcode = 'PA422';
  end if;
  v_balance := public.fixed_pocket_funds(v_pocket, p_source);
  v_missing := p_amount - v_balance;
  if v_missing > 0 then
    if not coalesce(p_cover_from_account, false) then
      raise exception 'El bolsillo no alcanza' using
        errcode = 'PA402', detail = v_missing::text;
    end if;
    select id into v_source from public.pockets where user_id = v_user and kind = p_source;
    if v_missing > public.pocket_balance(v_source) then
      raise exception 'No hay fondos para completar el pago' using errcode = 'PA422';
    end if;
    insert into public.movements (user_id, kind, origin, amount, occurred_on, pocket_id, to_pocket_id, description)
    values (v_user, 'transfer', 'manual', v_missing, p_occurred_on, v_source, v_pocket, 'Para completar el pago');
  end if;

  insert into public.movements (
    user_id, kind, origin, amount, occurred_on, pocket_id, category_id, description, fixed_due_on, fixed_source
  ) values (
    v_user, 'expense', 'manual', p_amount, p_occurred_on, v_pocket, v_fixed.category_id,
    left('Pago ' || v_fixed.name, 140), v_due, p_source
  )
  returning id into v_movement;

  update public.set_asides
  set paid_movement_id = v_movement
  where fixed_expense_id = p_fixed_expense
    and due_on = v_due;

  return v_movement;
end;
$$;

revoke execute on function public.pay_fixed_expense(uuid, integer, date, boolean, date, public.pocket_kind) from public, anon;
grant execute on function public.pay_fixed_expense(uuid, integer, date, boolean, date, public.pocket_kind) to authenticated;

-- Los apartados automáticos solo se revierten mientras sus fondos siguen en los bolsillos.
create function public.check_pay_period_reserves(p_period uuid, p_include_prior boolean)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.movements m
    join public.pockets p on p.id = m.pocket_id
    cross join lateral (
      select
        coalesce(m.to_pocket_id, m.pocket_id) as destination,
        case when m.kind = 'transfer' then p.kind else m.fixed_source end as source
    ) funds
    where m.pay_period_id = p_period
      and (m.origin = 'set_aside' and (p_include_prior or not m.fixed_prior)
        or p_include_prior and m.origin = 'opening_balance')
    group by funds.destination, funds.source
    having sum(m.amount) > public.fixed_pocket_funds(funds.destination, funds.source)
  ) then
    raise exception 'Ya usaste plata de estos apartados' using errcode = 'PA423';
  end if;
end;
$$;

revoke execute on function public.check_pay_period_reserves(uuid, boolean) from public, anon;
grant execute on function public.check_pay_period_reserves(uuid, boolean) to authenticated;

drop function public.update_pay_period(uuid, integer, date, public.pocket_kind);
grant update (expected_end_on) on public.pay_periods to authenticated;

create function public.update_pay_period(
  p_id uuid,
  p_amount integer,
  p_received_on date,
  p_pocket_kind public.pocket_kind default null,
  p_expected_end_on date default null
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_last public.pay_periods;
  v_previous_start date;
  v_pocket uuid;
  v_original_pocket uuid;
begin
  perform pg_advisory_xact_lock(hashtext('pay:' || v_user::text));

  v_last := public.latest_pay_period();
  if v_last.id is distinct from p_id then
    raise exception 'Solo se corrige el último pago' using errcode = 'PA409';
  end if;
  if p_amount is null or p_amount < 1 then
    raise exception 'El valor debe ser positivo' using errcode = 'check_violation';
  end if;
  if p_pocket_kind is not null and p_pocket_kind not in ('account', 'cash') then
    raise exception 'El pago entra a la cuenta o al efectivo' using errcode = 'check_violation';
  end if;
  if p_received_on > (select (now() at time zone time_zone)::date from public.profiles where id = v_user) then
    raise exception 'La fecha no puede ser después de hoy' using errcode = 'check_violation';
  end if;

  select max(started_on) into v_previous_start
  from public.pay_periods
  where user_id = v_user and id <> p_id;
  if p_received_on < v_previous_start then
    raise exception 'La fecha va antes de la quincena anterior' using errcode = 'check_violation';
  end if;

  if p_pocket_kind is not null then
    select id into v_pocket from public.pockets where user_id = v_user and kind = p_pocket_kind;
  end if;

  select pocket_id into v_original_pocket from public.movements where id = v_last.movement_id;
  if p_amount <> v_last.amount_received or p_received_on <> v_last.started_on
    or coalesce(v_pocket, v_original_pocket) <> v_original_pocket then
    perform public.check_pay_period_reserves(p_id, false);
    delete from public.movements
    where pay_period_id = p_id and origin = 'set_aside' and not fixed_prior;
  end if;

  update public.movements
  set amount = p_amount, occurred_on = p_received_on, pocket_id = coalesce(v_pocket, pocket_id)
  where id = v_last.movement_id;
  update public.pay_periods
  set amount_received = p_amount, started_on = p_received_on,
    expected_end_on = coalesce(p_expected_end_on, expected_end_on)
  where id = p_id;

  perform public.sync_set_asides();
end;
$$;

revoke execute on function public.update_pay_period(uuid, integer, date, public.pocket_kind, date) from public, anon;
grant execute on function public.update_pay_period(uuid, integer, date, public.pocket_kind, date) to authenticated;

create or replace function public.delete_pay_period(p_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_last public.pay_periods;
begin
  perform pg_advisory_xact_lock(hashtext('pay:' || v_user::text));

  v_last := public.latest_pay_period();
  if v_last.id is distinct from p_id then
    raise exception 'Solo se borra el último pago' using errcode = 'PA409';
  end if;
  if exists (
    select 1 from public.set_asides where pay_period_id = p_id and paid_movement_id is not null
  ) then
    raise exception 'La quincena tiene pagos marcados' using errcode = 'PA423';
  end if;
  perform public.check_pay_period_reserves(p_id, true);

  delete from public.movements where id = v_last.movement_id;
  perform public.sync_set_asides();
end;
$$;
