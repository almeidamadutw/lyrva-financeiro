create or replace function public.lyvra_hub_guard_api() returns void
language plpgsql stable security invoker set search_path = '' as $$
begin
  if current_user <> 'authenticated' then
    return;
  end if;
  if not public.lyvra_hub_session_permitted() then
    raise insufficient_privilege using message = 'Entre pelo CEO Club Hub para acessar o LYVRA.';
  end if;
end;
$$;

notify pgrst, 'reload schema';
