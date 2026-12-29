-- La cifra de «libre» debe coincidir con cómo se paga y se ahorra de verdad:
--   - un gasto fijo «mitad y mitad» se puede pagar en dos partes, una cada quincena;
--   - lo separado para una meta que no se aportó pasa a la meta con el pago siguiente.

-- ---------------------------------------------------------------------------
-- Gastos fijos que se pagan por partes
-- ---------------------------------------------------------------------------

alter table public.fixed_expenses
  add column per_period boolean not null default false,
  add constraint fixed_expenses_per_period check (
    not per_period or (split = 'half' and card_from is null)
  );

comment on column public.fixed_expenses.per_period is
  'Si se paga una parte cada quincena. El valor sigue siendo el del mes; cada parte tiene su propio vencimiento.';

grant update (per_period) on table public.fixed_expenses to authenticated;

-- El día `p_day` de ese mes, o el último si el mes es más corto.
create function public.month_day(p_month date, p_day integer)
returns date
language sql
immutable
set search_path = ''
as $$
  select date_trunc('month', p_month)::date
    + least(p_day, extract(day from (date_trunc('month', p_month) + interval '1 month - 1 day'))::integer)
    - 1;
$$;

revoke execute on function public.month_day(date, integer) from public, anon;
grant execute on function public.month_day(date, integer) to authenticated;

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
      f.per_period and period.pay_frequency = 'biweekly' as per_period,
      (f.created_at at time zone period.time_zone)::date as created_on,
      f.created_at <= period.created_at as existed,
      s.slot,
      period.pay_days[s.slot] as pay_day,
      -- El otro pago del mes: ahí termina la quincena de esta parte.
      period.pay_days[3 - s.slot] as end_day,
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
      pt.per_period,
      -- Una parte cada quincena: cada parte vence el día antes del pago siguiente.
      case when pt.per_period
        then public.month_day((m.month + make_interval(months => pt.slot - 1))::date, pt.end_day) - 1
        else public.month_day(m.month, pt.due_day)
      end as due_on,
      public.pay_instance_key(
        (case when pt.per_period or pt.due_day >= pt.pay_day
          then m.month else m.month - interval '1 month' end)::date,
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
      o.per_period,
      sum(o.amount)::integer as amount,
      coalesce(sum(o.amount) filter (
        where period.prior_covered and o.existed and o.covering <= period.previous_key
      ), 0)::integer as prior
    from occurrences o
    cross join period
    where o.covering <= period.key
      and o.due_on >= o.created_on
      and (o.covering > period.previous_key or (not o.per_period and o.due_on >= period.started_on))
    group by o.id, o.due_on, o.per_period
  ),
  targets as (
    select
      r.id,
      r.due_on,
      r.per_period,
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
    ) or (
      -- Si esta quincena ya se pagó cuando el gasto se pagaba todo junto, no se vuelve a pedir.
      t.per_period and exists (
        select 1 from public.set_asides s
        where s.fixed_expense_id = t.id and s.pay_period_id = p_period
          and s.paid_movement_id is not null
          and s.due_on not in (select r.due_on from required r where r.id = t.id)
      )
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
    select s.fixed_expense_id, sum(s.amount - s.prior_amount)::bigint as portion, p.id as pocket_id,
      f.amount as fixed_amount, f.per_period
    from public.set_asides s
    join public.pockets p on p.fixed_expense_id = s.fixed_expense_id
    join public.fixed_expenses f on f.id = s.fixed_expense_id
    where s.pay_period_id = p_period
      and s.paid_movement_id is null
      and not exists (
        select 1 from public.movements m
        where m.pay_period_id = p_period and m.origin = 'set_aside' and not m.fixed_prior and m.to_pocket_id = p.id
      )
    group by s.fixed_expense_id, p.id, f.amount, f.per_period
    order by min(s.due_on), s.fixed_expense_id
  loop
    select case when r.per_period then sum(amount) else count(distinct due_on) * r.fixed_amount end
    into v_cap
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

-- Igual que antes, pero una parte vencida pide solo esa parte, no el valor del mes.
create or replace function public.period_spending_inputs(p_period uuid, p_today date)
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
with current_period as (
  select p.*,
    (
      select n.started_on
      from public.pay_periods n
      where n.user_id = p.user_id and (n.pay_month, n.pay_slot) > (p.pay_month, p.pay_slot)
      order by n.pay_month, n.pay_slot
      limit 1
    ) as next_start
  from public.pay_periods p
  where p.id = p_period and p.user_id = (select auth.uid())
),
period as (
  select p.*, least(p_today + 1, coalesce(p.next_start, p_today + 1)) as cutoff
  from current_period p
),
ledger as (
  select m.*, p.kind as source_kind
  from period a
  join public.movements m on m.user_id = a.user_id and (
    m.occurred_on < a.cutoff
    or (
      a.next_start = a.started_on and m.occurred_on = a.cutoff
      and exists (
        select 1 from public.pay_periods p
        where p.user_id = a.user_id and (p.pay_month, p.pay_slot) <= (a.pay_month, a.pay_slot)
          and (p.movement_id = m.id or p.id = m.pay_period_id)
      )
    )
  )
  join public.pockets p on p.id = m.pocket_id
),
entries as (
  select m.pocket_id, case when m.kind = 'income' then m.amount else -m.amount end as amount
  from ledger m
  union all
  select m.to_pocket_id, m.amount from ledger m where m.to_pocket_id is not null
),
balances as (
  select p.id, p.kind, sum(e.amount) as balance
  from entries e join public.pockets p on p.id = e.pocket_id
  where p.kind in ('account', 'cash', 'fixed_expense')
  group by p.id, p.kind
),
-- Cada vencimiento puede tener aportes en varios pagos. Exigimos lo que ya correspondía
-- apartar en este período, o el valor entero si el vencimiento ya pasó.
commitments as (
  select pocket.id as pocket_id, s.due_on,
    case when s.due_on <= a.cutoff - 1 and not f.per_period then greatest(sum(s.amount), f.amount)
      else sum(s.amount) end as target,
    bool_or(m.id is not null) as covered_by_payment
  from period a
  join public.set_asides s on s.user_id = a.user_id and s.source = 'fixed_expense'
  join public.pay_periods p on p.id = s.pay_period_id
    and (p.pay_month, p.pay_slot) <= (a.pay_month, a.pay_slot)
  join public.fixed_expenses f on f.id = s.fixed_expense_id
  join public.pockets pocket on pocket.fixed_expense_id = f.id
  left join ledger m on m.id = s.paid_movement_id
  group by pocket.id, s.due_on, f.amount, f.per_period, a.cutoff
),
targets as (
  select c.pocket_id, sum(c.target) as amount
  from commitments c
  where not c.covered_by_payment
    and not exists (
      select 1 from ledger m
      where m.pocket_id = c.pocket_id and m.kind = 'expense' and m.fixed_due_on = c.due_on
    )
  group by c.pocket_id
),
period_activity as (
  select m.* from period a join ledger m on m.occurred_on >= a.started_on
),
categories_spent as (
  select m.category_id, sum(m.amount) as amount
  from period_activity m
  where m.kind = 'expense' and m.origin = 'manual' and m.source_kind in ('account', 'cash')
  group by m.category_id
),
budget_rows as (
  select coalesce(b.category_id, s.category_id) as category_id,
    coalesce(c.name, 'Sin categoría') as name, c.icon,
    b.amount as planned, coalesce(s.amount,0) as spent
  from (
    select b.* from period a join public.period_budgets b on b.pay_period_id = a.id
  ) b
  full join categories_spent s using (category_id)
  left join public.categories c on c.id = coalesce(b.category_id, s.category_id)
)
select jsonb_build_object(
  'startsOn', a.started_on,
  'expectedEndOn', a.expected_end_on,
  'nextStart', a.next_start,
  'asOf', greatest(a.started_on, a.cutoff - 1),
  'received', a.amount_received,
  'liquid', coalesce((select sum(b.balance) from balances b), 0),
  'protected', coalesce((select sum(greatest(0,b.balance)) from balances b where b.kind = 'fixed_expense'), 0),
  'missing', coalesce((
    select sum(greatest(0, t.amount - greatest(0,coalesce(b.balance,0))))
    from targets t left join balances b on b.id=t.pocket_id
  ), 0),
  'fixedPaid', coalesce((
    select sum(m.amount) from period_activity m where m.kind='expense' and m.source_kind='fixed_expense'
  ),0),
  'reconciled', coalesce((
    select sum(case when m.kind='income' then m.amount else -m.amount end) from period_activity m
    where m.origin='reconciliation' and m.source_kind in ('account','cash')
  ),0),
  'categories', coalesce((select jsonb_agg(to_jsonb(b) order by b.name, b.category_id) from budget_rows b), '[]'::jsonb)
)
from period a;
$$;

-- ---------------------------------------------------------------------------
-- Lo separado para las metas
-- ---------------------------------------------------------------------------

-- Lo de una meta puede salir a la vez de la cuenta y del efectivo.
drop index public.movements_one_set_aside_per_period;
create unique index movements_one_set_aside_per_period
  on public.movements (pay_period_id, pocket_id, to_pocket_id, fixed_prior) where origin = 'set_aside';
