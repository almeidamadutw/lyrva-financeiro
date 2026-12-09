set local lock_timeout = '4s';

-- GoTrue applies app_metadata after INSERT, inside the same admin creation transaction.
create or replace function private.lyvra_hub_finish_auth_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare account_binding text;
begin
  select u.raw_app_meta_data->>'lyvra_hub_account' into account_binding
  from auth.users u
  where u.id = new.id and u.email = new.email;

  perform private.lyvra_hub_create_profile(new.id, new.email, account_binding);
  return new;
end;
$$;
revoke all on function private.lyvra_hub_finish_auth_user() from public, anon, authenticated, service_role;

create or replace trigger on_auth_user_created
after insert on auth.users for each row
when (new.email is distinct from 'hub-' || new.id::text || '@acesso.lyvra.invalid')
execute function private.handle_new_auth_user();

drop trigger if exists lyvra_hub_auth_user_created on auth.users;
create constraint trigger lyvra_hub_auth_user_created
after insert on auth.users deferrable initially deferred for each row
when (new.email = 'hub-' || new.id::text || '@acesso.lyvra.invalid')
execute function private.lyvra_hub_finish_auth_user();

create or replace function public.lyvra_hub_prepare_profile(
  p_account uuid, p_subject uuid, p_role text, p_units text[], p_area text, p_new boolean, p_name text
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_units text[] := private.lyvra_hub_unit_codes(p_units);
  effective_area text := case p_role
    when 'membro' then p_area when 'suporte' then 'support'
    when 'gestora' then 'management' when 'ceo' then 'management' end;
begin
  if p_new is not true or p_account is null or p_subject is null or effective_area is null
    or (p_role = 'membro' and p_area not in ('collections', 'invoices', 'reminders'))
    or (p_role <> 'membro' and p_area is not null and p_area <> effective_area)
    or p_units is null or cardinality(v_units) not between 1 and 100
    or cardinality(v_units) <> cardinality(p_units)
    or p_name is null or length(btrim(p_name)) not between 2 and 120 then
    return false;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('lyvra.hub.profile.' || p_subject::text, 0));
  if exists (select 1 from auth.users where id = p_subject) then
    return public.lyvra_hub_validate_identity(p_account, p_subject, p_role, v_units, p_area, true);
  end if;
  if (select count(*) from public.units u where u.is_active and u.code = any(v_units)) <> cardinality(v_units) then
    return false;
  end if;

  insert into private.lyvra_hub_profile_intents as current (
    subject, account, role, area, units, full_name, expires_at
  ) values (p_subject, p_account, p_role, effective_area, v_units, btrim(p_name), now() + interval '5 minutes')
  on conflict (subject) do update set
    role = excluded.role, area = excluded.area, units = excluded.units,
    full_name = excluded.full_name, expires_at = excluded.expires_at
  where current.account = excluded.account and (
    current.expires_at <= now()
    or (current.role = excluded.role and current.area = excluded.area and current.units = excluded.units)
  );
  return found;
end;
$$;
revoke all on function public.lyvra_hub_prepare_profile(uuid, uuid, text, text[], text, boolean, text)
from public, anon, authenticated;
grant execute on function public.lyvra_hub_prepare_profile(uuid, uuid, text, text[], text, boolean, text)
to service_role;
