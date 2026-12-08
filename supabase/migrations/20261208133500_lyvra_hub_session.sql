set local lock_timeout = '4s';

create table if not exists private.lyvra_hub_cutover (
  singleton boolean primary key default true check (singleton),
  required boolean not null default false
);
insert into private.lyvra_hub_cutover default values on conflict do nothing;

create table if not exists private.lyvra_hub_profile_intents (
  subject uuid primary key,
  account uuid not null,
  role text not null,
  area text not null,
  units text[] not null,
  full_name text not null,
  expires_at timestamptz not null
);

create table if not exists private.lyvra_hub_sessions (
  session_id uuid primary key references auth.sessions(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  credential text not null check (length(credential) between 40 and 6000),
  account uuid not null,
  subject uuid not null references public.profiles(user_id) on delete cascade,
  role text not null,
  area text not null,
  units text[] not null,
  expires_at timestamptz not null,
  lease_until timestamptz not null,
  revoked_at timestamptz
);

alter table private.lyvra_hub_cutover enable row level security;
alter table private.lyvra_hub_profile_intents enable row level security;
alter table private.lyvra_hub_sessions enable row level security;
revoke all on private.lyvra_hub_cutover, private.lyvra_hub_profile_intents,
  private.lyvra_hub_sessions from public, anon, authenticated, service_role;

create or replace function public.lyvra_hub_only() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select required from private.lyvra_hub_cutover where singleton), true);
$$;
revoke all on function public.lyvra_hub_only() from public;
grant execute on function public.lyvra_hub_only() to anon, authenticated, service_role;

create or replace function private.lyvra_hub_unit_codes(p_units text[]) returns text[]
language sql immutable set search_path = '' as $$
  select array(select distinct case lower(btrim(code))
    when 'salto' then 'salto_de_pirapora'
    when 'salto de pirapora' then 'salto_de_pirapora'
    when 'salto-de-pirapora' then 'salto_de_pirapora'
    else lower(btrim(code)) end
    from unnest(p_units) as code where nullif(btrim(code), '') is not null order by 1);
$$;

create or replace function private.lyvra_hub_profile_units(p_subject uuid) returns text[]
language sql stable security definer set search_path = '' as $$
  select array(select u.code from public.profile_units pu join public.units u on u.id = pu.unit_id
    where pu.user_id = p_subject and u.is_active order by u.code);
$$;

create or replace function public.lyvra_hub_validate_identity(
  p_account uuid, p_subject uuid, p_role text, p_units text[], p_area text, p_new boolean
) returns boolean language sql stable security definer set search_path = '' as $$
  select p_account is not null and p_new is not null and coalesce(cardinality(p_units) between 1 and 100, false)
    and cardinality(p_units) = cardinality(private.lyvra_hub_unit_codes(p_units))
    and exists (
      select 1 from public.profiles p join auth.users a on a.id = p.user_id
      where p.user_id = p_subject and p.is_active and p.role = p_role
        and private.lyvra_hub_profile_units(p.user_id) = private.lyvra_hub_unit_codes(p_units)
        and (p_area is null or p.operational_area = p_area)
        and (
          (not p_new and (a.raw_app_meta_data->>'lyvra_hub_account' is null
            or a.raw_app_meta_data->>'lyvra_hub_account' = p_account::text))
          or (p_new and a.email = 'hub-' || p_subject::text || '@acesso.lyvra.invalid'
            and a.raw_app_meta_data->>'lyvra_hub_account' = p_account::text
            and (p.role <> 'membro' or p_area in ('collections', 'invoices', 'reminders')))
        )
    );
$$;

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
  on conflict (subject) do update set full_name = excluded.full_name, expires_at = excluded.expires_at
  where current.account = excluded.account and current.role = excluded.role
    and current.area = excluded.area and current.units = excluded.units;
  return found;
end;
$$;

create or replace function private.lyvra_hub_create_profile(p_subject uuid, p_email text, p_account text) returns void
language plpgsql security definer set search_path = '' as $$
declare intent private.lyvra_hub_profile_intents%rowtype;
begin
  delete from private.lyvra_hub_profile_intents
  where subject = p_subject and account::text = p_account
    and expires_at > now()
  returning * into intent;
  if not found then raise exception 'Este perfil não tem uma autorização ativa do CEO Club Hub.'; end if;
  if (select count(*) from public.units u where u.is_active and u.code = any(intent.units)) <> cardinality(intent.units) then
    raise exception 'As unidades autorizadas para este perfil mudaram.';
  end if;

  insert into public.profiles (user_id, email, full_name, role, operational_area)
  values (p_subject, p_email, intent.full_name, intent.role, intent.area);
  insert into public.profile_units (user_id, unit_id)
  select p_subject, u.id from public.units u where u.is_active and u.code = any(intent.units);
end;
$$;

-- Preserve the current native invitation trigger, including assigned-unit workflow.
create or replace function private.handle_new_auth_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare matched_invitation public.staff_invitations%rowtype;
begin
  if new.email = 'hub-' || new.id::text || '@acesso.lyvra.invalid' then
    perform private.lyvra_hub_create_profile(new.id, new.email, new.raw_app_meta_data->>'lyvra_hub_account');
    return new;
  end if;

  select invitation.* into matched_invitation
  from public.staff_invitations invitation
  where invitation.email = lower(new.email)
    and invitation.status = 'pending'
    and (invitation.expires_at is null or invitation.expires_at > now())
  for update;

  if matched_invitation.id is null then
    raise exception 'Este acesso não possui convite ativo.';
  end if;

  insert into public.profiles (
    user_id, email, full_name, role, username, recovery_unit_id, last_unit_id, operational_area
  ) values (
    new.id,
    lower(new.email),
    matched_invitation.full_name,
    matched_invitation.role,
    matched_invitation.username,
    matched_invitation.recovery_unit_id,
    matched_invitation.recovery_unit_id,
    case
      when matched_invitation.role in ('gestora','ceo') then 'management'
      else matched_invitation.operational_area
    end
  );

  insert into public.profile_units (user_id, unit_id)
  select new.id, invitation_unit.unit_id
  from public.staff_invitation_units invitation_unit
  where invitation_unit.invitation_id = matched_invitation.id;

  if matched_invitation.role = 'membro' and matched_invitation.operational_area = 'collections' then
    update public.units u
    set collection_assignee_user_id = new.id
    where u.id in (
      select iu.unit_id from public.staff_invitation_units iu
      where iu.invitation_id = matched_invitation.id
    );
  elsif matched_invitation.role = 'membro' and matched_invitation.operational_area = 'reminders' then
    update public.units u
    set payment_reminder_assignee_user_id = new.id
    where u.id in (
      select iu.unit_id from public.staff_invitation_units iu
      where iu.invitation_id = matched_invitation.id
    );
  end if;

  update public.staff_invitations
  set status = 'accepted', accepted_at = now(), accepted_user_id = new.id
  where id = matched_invitation.id;

  return new;
end;
$$;

create or replace function public.lyvra_hub_register_session(
  p_account uuid, p_subject uuid, p_role text, p_units text[], p_area text, p_new boolean,
  p_session uuid, p_expires timestamptz, p_token text, p_credential text
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_native_area text;
  v_units text[] := private.lyvra_hub_unit_codes(p_units);
begin
  if p_expires is null or p_expires <= now() or p_expires > now() + interval '8 hours'
    or p_token is null or p_token !~ '^[0-9a-f]{64}$'
    or p_credential is null or length(p_credential) not between 40 and 6000
    or public.lyvra_hub_validate_identity(p_account, p_subject, p_role, p_units, p_area, p_new) is not true
    or not exists (select 1 from auth.sessions s where s.id = p_session and s.user_id = p_subject
      and (s.not_after is null or s.not_after > now())) then
    return false;
  end if;

  select operational_area into v_native_area from public.profiles where user_id = p_subject;
  insert into private.lyvra_hub_sessions (
    session_id, token_hash, credential, account, subject, role, area, units, expires_at, lease_until
  ) values (
    p_session, p_token, p_credential, p_account, p_subject, p_role, v_native_area, v_units,
    p_expires, least(p_expires, now() + interval '75 seconds')
  ) on conflict do nothing;

  return exists (select 1 from private.lyvra_hub_sessions h where h.session_id = p_session
    and h.token_hash = p_token and h.account = p_account and h.subject = p_subject
    and h.role = p_role and h.area = v_native_area and h.units = v_units and h.expires_at = p_expires
    and h.revoked_at is null);
end;
$$;

create or replace function public.lyvra_hub_read_session(
  p_account uuid, p_subject uuid, p_role text, p_units text[], p_area text, p_new boolean, p_token text
) returns text language sql volatile security definer set search_path = '' as $$
  update private.lyvra_hub_sessions h set lease_until = least(h.expires_at, now() + interval '75 seconds')
  from public.profiles p, auth.sessions s
  where h.token_hash = p_token and h.account = p_account and h.subject = p_subject
    and h.role = p_role and h.units = private.lyvra_hub_unit_codes(p_units)
    and h.revoked_at is null and h.expires_at > now()
    and p.user_id = h.subject and p.operational_area = h.area
    and s.id = h.session_id and s.user_id = h.subject and (s.not_after is null or s.not_after > now())
    and public.lyvra_hub_validate_identity(p_account, p_subject, p_role, p_units, p_area, p_new)
  returning h.credential;
$$;

create or replace function public.lyvra_hub_close_session(p_token text) returns void
language sql security definer set search_path = '' as $$
  update private.lyvra_hub_sessions set revoked_at = now() where token_hash = p_token and revoked_at is null;
$$;

create or replace function public.lyvra_hub_session_permitted() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from auth.sessions s
    left join private.lyvra_hub_sessions h on h.session_id = s.id
    left join public.profiles p on p.user_id = h.subject
    where s.user_id = (select auth.uid()) and s.id::text = (select auth.jwt()->>'session_id')
      and (s.not_after is null or s.not_after > now())
      and ((h.session_id is null and not public.lyvra_hub_only())
        or (h.subject = s.user_id and h.revoked_at is null and h.lease_until > now()
          and p.is_active and p.role = h.role and p.operational_area = h.area
          and private.lyvra_hub_profile_units(h.subject) = h.units))
  );
$$;

create or replace function public.lyvra_hub_guard_api() returns void
language plpgsql stable security invoker set search_path = '' as $$
begin
  if current_user = 'authenticated' and not public.lyvra_hub_session_permitted() then
    raise insufficient_privilege using message = 'Entre pelo CEO Club Hub para acessar o LYVRA.';
  end if;
end;
$$;

revoke all on function private.lyvra_hub_unit_codes(text[]), private.lyvra_hub_profile_units(uuid),
  private.lyvra_hub_create_profile(uuid,text,text) from public, anon, authenticated, service_role;
revoke all on function public.lyvra_hub_validate_identity(uuid,uuid,text,text[],text,boolean),
  public.lyvra_hub_prepare_profile(uuid,uuid,text,text[],text,boolean,text),
  public.lyvra_hub_register_session(uuid,uuid,text,text[],text,boolean,uuid,timestamptz,text,text),
  public.lyvra_hub_read_session(uuid,uuid,text,text[],text,boolean,text),
  public.lyvra_hub_close_session(text) from public, anon, authenticated;
grant execute on function public.lyvra_hub_validate_identity(uuid,uuid,text,text[],text,boolean),
  public.lyvra_hub_prepare_profile(uuid,uuid,text,text[],text,boolean,text),
  public.lyvra_hub_register_session(uuid,uuid,text,text[],text,boolean,uuid,timestamptz,text,text),
  public.lyvra_hub_read_session(uuid,uuid,text,text[],text,boolean,text),
  public.lyvra_hub_close_session(text) to service_role;
revoke all on function public.lyvra_hub_session_permitted(), public.lyvra_hub_guard_api() from public, anon, authenticated;
grant execute on function public.lyvra_hub_session_permitted() to authenticated;
grant execute on function public.lyvra_hub_guard_api() to anon, authenticated, service_role;

do $$
begin
  if exists (select 1 from pg_db_role_setting s cross join lateral unnest(s.setconfig) c
    where s.setrole = 'authenticator'::regrole and c like 'pgrst.db_pre_request=%'
      and c <> 'pgrst.db_pre_request=public.lyvra_hub_guard_api') then
    raise exception 'Revise a verificação de sessão PostgREST já configurada antes da migração.';
  end if;
end;
$$;
alter role authenticator set pgrst.db_pre_request = 'public.lyvra_hub_guard_api';

-- Storage requests do not run the PostgREST guard. Preserve the bucket policies
-- and apply the same session rule in the app-owned predicates they already use.
create or replace function private.can_upload_invoice_proof(p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select (select public.lyvra_hub_session_permitted()) and exists (
    select 1 from private.invoice_available_for_delivery(
      private.invoice_proof_installment(p_path, (select auth.uid()))
    ) fiscal
    where private.current_user_can_edit_financial_setup(fiscal.unit_id)
  );
$$;

create or replace function private.can_remove_unregistered_invoice_proof(p_object_id uuid, p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select (select public.lyvra_hub_session_permitted()) and exists (
    select 1 from public.installments i
    where i.id = private.invoice_proof_installment(p_path, (select auth.uid()))
      and private.current_user_can_edit_financial_setup(i.unit_id)
  ) and not exists (
    select 1 from private.invoice_deliveries d where d.proof_object_id = p_object_id
  );
$$;

create or replace function private.can_download_invoice_proof(p_object_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select (select public.lyvra_hub_session_permitted()) and exists (
    select 1 from private.invoice_deliveries d
    where d.proof_object_id = p_object_id and private.can_read_invoice_delivery(d.unit_id)
  );
$$;

notify pgrst, 'reload config';
notify pgrst, 'reload schema';
