-- La nueva quincena hereda el plan de gastos variables dentro de la transacción del sueldo.
create function public.copy_previous_period_budgets()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  insert into public.period_budgets (user_id, pay_period_id, category_id, amount)
  select new.user_id, new.id, b.category_id, b.amount
  from public.period_budgets b
  join public.categories c on c.id = b.category_id
  where b.pay_period_id = (
    select p.id
    from public.pay_periods p
    where p.user_id = new.user_id and (p.pay_month, p.pay_slot) < (new.pay_month, new.pay_slot)
    order by p.pay_month desc, p.pay_slot desc
    limit 1
  )
  and c.kind = 'expense'
  and c.archived_at is null;

  return new;
end;
$$;

revoke execute on function public.copy_previous_period_budgets() from public, anon, authenticated;

create trigger pay_periods_copy_budgets
after insert on public.pay_periods
for each row execute function public.copy_previous_period_budgets();
