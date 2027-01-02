-- A long gap can exceed the API default when reconciling past months.
-- Scope the budget to this service-only RPC, below the 60 s dispatch limit.
-- No global settings, financial data, permissions or processing rules change.
do $preflight$
begin
  if has_function_privilege('anon','public.apply_checkout_window(uuid,date,jsonb,integer)','EXECUTE')
    or has_function_privilege('authenticated','public.apply_checkout_window(uuid,date,jsonb,integer)','EXECUTE')
    or not has_function_privilege('service_role','public.apply_checkout_window(uuid,date,jsonb,integer)','EXECUTE') then
    raise exception 'Unexpected checkout RPC permissions';
  end if;
end $preflight$;

alter function public.apply_checkout_window(uuid,date,jsonb,integer)
  set statement_timeout to '50s';
notify pgrst, 'reload schema';
