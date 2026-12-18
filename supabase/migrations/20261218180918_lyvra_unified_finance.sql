-- The operational member role covers all three routines in assigned units.
-- Keep older area values intact for previously issued SSO grants and sessions.
set local lock_timeout='4s';
alter table public.profiles drop constraint profiles_operational_area_check,
  add constraint profiles_operational_area_check check (
    operational_area in ('none','reminders','collections','invoices','management','support','financeiro')
    and (operational_area <> 'financeiro' or role='membro')
  );
alter table public.staff_invitations drop constraint staff_invitations_operational_area_check,
  add constraint staff_invitations_operational_area_check check (
    operational_area in ('none','reminders','collections','invoices','management','financeiro')
    and (operational_area <> 'financeiro' or role='membro')
  );

CREATE OR REPLACE FUNCTION private.reserve_payment_reminder_dispatch(p_unit_code text, p_day date, p_task_id bigint, p_request_id uuid, p_requested_by uuid, p_opt_in_confirmed boolean, p_waba_id text, p_phone_number_id text, p_payer_first_name text, p_payer_phone text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '8s'
AS $function$
begin
  if p_request_id is null or p_requested_by is null or p_task_id is null
    or p_opt_in_confirmed is distinct from true then
    return false;
  end if;

  insert into private.payment_reminder_dispatches (
    request_id, unit_id, task_id, installment_id, due_date, requested_by, opt_in_confirmed_at,
    waba_id, phone_number_id, payer_phone_last4
  )
  select p_request_id, c.unit_id, c.task_id, c.installment_id, c.due_date, p_requested_by, now(),
    creds.waba_id, creds.phone_number_id, right(c.payer_phone, 4)
  from private.payment_reminder_dispatch_candidates(p_unit_code, p_day, p_task_id) c
  join private.payment_reminder_pilot_permit permit
    on permit.unit_id = c.unit_id and permit.task_id = c.task_id and permit.due_date = c.due_date
    and sha256(convert_to(c.payer_phone, 'UTF8')) = permit.payer_phone_hash
    and permit.expires_at > statement_timestamp()
  join public.profile_units membership on membership.unit_id = c.unit_id and membership.user_id = p_requested_by
  join public.profiles actor on actor.user_id = membership.user_id
    and actor.is_active and actor.role <> 'suporte' and actor.operational_area is distinct from 'support'
    and (actor.role in ('gestora', 'ceo') or (actor.role='membro' and actor.operational_area in ('financeiro','reminders','collections','invoices')))
  join private.whatsapp_embedded_credentials creds on creds.unit_id = c.unit_id
    and creds.waba_id = p_waba_id and creds.phone_number_id = p_phone_number_id
    and creds.token_cipher <> '' and creds.token_iv <> ''
  join public.integration_connections connection on connection.unit_id = c.unit_id
    and connection.provider = 'whatsapp' and connection.status in ('pending', 'connected')
    and connection.secret_reference = 'private.whatsapp_embedded_credentials:' || c.unit_id
    and connection.non_secret_config->>'waba_id' = creds.waba_id
    and connection.non_secret_config->>'phone_number_id' = creds.phone_number_id
    and connection.non_secret_config->>'template_boleto_d1_status' = 'APPROVED'
    and nullif(btrim(connection.non_secret_config->>'template_boleto_d1'), '') is not null
    and connection.non_secret_config->>'template_language' = 'pt_BR'
  where c.payer_phone = p_payer_phone and c.payer_first_name = p_payer_first_name
  for share of permit
  on conflict do nothing;

  return found;
end;
$function$;

CREATE OR REPLACE FUNCTION public.lyvra_hub_prepare_profile(p_account uuid, p_subject uuid, p_role text, p_units text[], p_area text, p_new boolean, p_name text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_units text[] := private.lyvra_hub_unit_codes(p_units);
  effective_area text := case p_role
    when 'membro' then p_area when 'suporte' then 'support'
    when 'gestora' then 'management' when 'ceo' then 'management' end;
begin
  if p_new is not true or p_account is null or p_subject is null or effective_area is null
    or (p_role = 'membro' and p_area not in ('financeiro', 'collections', 'invoices', 'reminders'))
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
$function$;

CREATE OR REPLACE FUNCTION public.lyvra_hub_validate_identity(p_account uuid, p_subject uuid, p_role text, p_units text[], p_area text, p_new boolean)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
            and (p.role <> 'membro' or p_area in ('financeiro', 'collections', 'invoices', 'reminders')))
        )
    );
$function$;
