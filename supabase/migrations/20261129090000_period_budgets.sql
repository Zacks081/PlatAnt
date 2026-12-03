-- Topes voluntarios por categoría. Se guardan separados de los fondos protegidos.
create table public.period_budgets (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  pay_period_id uuid not null,
  category_id uuid not null,
  amount integer not null check (amount > 0 and amount <= 2000000000),
  primary key (pay_period_id, category_id),
  foreign key (user_id, pay_period_id) references public.pay_periods(user_id, id) on delete cascade,
  foreign key (user_id, category_id) references public.categories(user_id, id) on delete cascade
);

alter table public.period_budgets enable row level security;
revoke all on public.period_budgets from anon, authenticated;
grant select, insert, delete on public.period_budgets to authenticated;
grant update (amount) on public.period_budgets to authenticated;

create policy period_budgets_read on public.period_budgets for select to authenticated
  using (user_id = (select auth.uid()));
create policy period_budgets_write on public.period_budgets for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.categories c
      where c.id = category_id and c.kind = 'expense' and c.archived_at is null
    )
  );
create policy period_budgets_update on public.period_budgets for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy period_budgets_delete on public.period_budgets for delete to authenticated
  using (user_id = (select auth.uid()));

-- Una lectura consistente de movimientos, reservas y topes. El día del próximo pago real
-- pertenece al período que abre. Las correcciones de movimientos vuelven a calcular el cierre.
create function public.period_spending_inputs(p_period uuid, p_today date)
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
    case when s.due_on <= a.cutoff - 1 then greatest(sum(s.amount), f.amount)
      else sum(s.amount) end as target,
    bool_or(m.id is not null) as covered_by_payment
  from period a
  join public.set_asides s on s.user_id = a.user_id and s.source = 'fixed_expense'
  join public.pay_periods p on p.id = s.pay_period_id
    and (p.pay_month, p.pay_slot) <= (a.pay_month, a.pay_slot)
  join public.fixed_expenses f on f.id = s.fixed_expense_id
  join public.pockets pocket on pocket.fixed_expense_id = f.id
  left join ledger m on m.id = s.paid_movement_id
  group by pocket.id, s.due_on, f.amount, a.cutoff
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

revoke execute on function public.period_spending_inputs(uuid, date) from public, anon;
grant execute on function public.period_spending_inputs(uuid, date) to authenticated;

create function public.save_period_budget(p_period uuid, p_category uuid, p_amount integer)
returns void
language plpgsql security invoker
set search_path = ''
as $$
begin
  if p_amount = 0 then
    delete from public.period_budgets where pay_period_id = p_period and category_id = p_category;
  else
    insert into public.period_budgets (pay_period_id, category_id, amount)
    values (p_period, p_category, p_amount)
    on conflict (pay_period_id, category_id) do update set amount = excluded.amount;
  end if;
end;
$$;

revoke execute on function public.save_period_budget(uuid, uuid, integer) from public, anon;
grant execute on function public.save_period_budget(uuid, uuid, integer) to authenticated;
