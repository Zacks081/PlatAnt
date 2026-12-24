-- La vista previa de la primera quincena también sirve en el paso de presupuestos (antes de
-- terminarlo), para avisar si los presupuestos suman más que lo libre. Todo se deshace al final.
create or replace function public.preview_first_period(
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
    update public.profiles set onboarding_step = 7
    where id = (select auth.uid()) and onboarding_step < 7;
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
