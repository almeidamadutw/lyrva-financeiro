insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('whatsapp-reminder-media', 'whatsapp-reminder-media', false, 5242880, array['image/png', 'image/jpeg'])
on conflict (id) do nothing;

create table private.whatsapp_reminder_internal_tests (
  id uuid primary key,
  unit_id bigint not null references public.units(id),
  requested_by uuid,
  waba_id text not null,
  phone_number_id text not null,
  status text not null default 'preparing' check (status in (
    'preparing','submitting','accepted','unconfirmed','sent','delivered','read','failed'
  )),
  external_message_id text unique,
  provider_at timestamptz,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on private.whatsapp_reminder_internal_tests (unit_id, created_at desc);
revoke all on private.whatsapp_reminder_internal_tests from public, anon, authenticated;
grant select, insert, update on private.whatsapp_reminder_internal_tests to service_role;

create function public.get_whatsapp_reminder_internal_test(p_unit_code text, p_request_id uuid default null)
returns jsonb
language sql stable security invoker set search_path = ''
as $fn$
  select jsonb_build_object(
    'unit_id', u.id,
    'sender_phone', sender.non_secret_config->>'phone_display',
    'recipient_phone', recipient.non_secret_config->>'phone_display',
    'test', (
      select jsonb_build_object(
        'id', t.id,
        'status', case
          when t.updated_at < now() - interval '2 minutes' and t.status = 'preparing' then 'failed'
          when t.updated_at < now() - interval '2 minutes' and t.status = 'submitting' then 'unconfirmed'
          else t.status end,
        'errorCode', t.error_code,
        'updatedAt', t.updated_at
      )
      from private.whatsapp_reminder_internal_tests t
      where t.unit_id = u.id and (p_request_id is null or t.id = p_request_id)
      order by t.created_at desc, t.id
      limit 1
    )
  )
  from public.units u
  left join public.integration_connections sender on sender.unit_id = u.id and sender.provider = 'whatsapp'
  left join public.units other on other.is_active and other.code = case u.code
    when 'sorocaba' then 'salto_de_pirapora' when 'salto_de_pirapora' then 'sorocaba' end
  left join public.integration_connections recipient on recipient.unit_id = other.id and recipient.provider = 'whatsapp'
    and exists (
      select 1 from private.whatsapp_embedded_credentials c
      where c.unit_id = other.id
        and c.waba_id = recipient.non_secret_config->>'waba_id'
        and c.phone_number_id = recipient.non_secret_config->>'phone_number_id'
        and recipient.secret_reference = 'private.whatsapp_embedded_credentials:' || other.id
    )
  where u.code = p_unit_code and u.is_active;
$fn$;

create function public.reserve_whatsapp_reminder_internal_test(
  p_unit_code text, p_request_id uuid, p_requested_by uuid,
  p_waba_id text, p_phone_number_id text
)
returns boolean
language plpgsql security invoker set search_path = ''
as $fn$
declare
  v_unit_id bigint;
  v_credentials jsonb;
  v_inserted integer;
begin
  select id into v_unit_id from public.units where code = p_unit_code and is_active;
  if not found then return false; end if;

  perform pg_catalog.pg_advisory_xact_lock(746209000 + v_unit_id);
  v_credentials := public.get_whatsapp_reminder_template_credentials(p_unit_code);
  if v_credentials is null
    or v_credentials->>'waba_id' is distinct from p_waba_id
    or v_credentials->>'phone_number_id' is distinct from p_phone_number_id then
    return false;
  end if;

  update private.whatsapp_reminder_internal_tests
  set status = case status when 'preparing' then 'failed' else 'unconfirmed' end,
      error_code = 'interrupted', updated_at = now()
  where unit_id = v_unit_id and status in ('preparing', 'submitting')
    and updated_at < now() - interval '2 minutes';

  if exists (select 1 from private.whatsapp_reminder_internal_tests
             where unit_id = v_unit_id and status in ('preparing', 'submitting')) then
    return false;
  end if;

  insert into private.whatsapp_reminder_internal_tests (id, unit_id, requested_by, waba_id, phone_number_id)
  values (p_request_id, v_unit_id, p_requested_by, p_waba_id, p_phone_number_id)
  on conflict (id) do nothing;
  get diagnostics v_inserted = row_count;
  return v_inserted = 1;
end
$fn$;

create function public.advance_whatsapp_reminder_internal_test(
  p_request_id uuid, p_from text, p_status text,
  p_external_message_id text default null, p_error_code text default null
)
returns boolean
language plpgsql security invoker set search_path = ''
as $fn$
begin
  if not coalesce(
    (p_from = 'preparing' and p_status in ('submitting','failed'))
    or (p_from = 'submitting' and p_status in ('accepted','failed','unconfirmed')), false
  ) then return false; end if;

  update private.whatsapp_reminder_internal_tests
  set status = p_status, external_message_id = coalesce(p_external_message_id, external_message_id),
      error_code = p_error_code, updated_at = now()
  where id = p_request_id and status = p_from;
  return found;
end
$fn$;

revoke all on function public.get_whatsapp_reminder_internal_test(text,uuid) from public, anon, authenticated;
revoke all on function public.reserve_whatsapp_reminder_internal_test(text,uuid,uuid,text,text) from public, anon, authenticated;
revoke all on function public.advance_whatsapp_reminder_internal_test(uuid,text,text,text,text) from public, anon, authenticated;
grant execute on function public.get_whatsapp_reminder_internal_test(text,uuid) to service_role;
grant execute on function public.reserve_whatsapp_reminder_internal_test(text,uuid,uuid,text,text) to service_role;
grant execute on function public.advance_whatsapp_reminder_internal_test(uuid,text,text,text,text) to service_role;
