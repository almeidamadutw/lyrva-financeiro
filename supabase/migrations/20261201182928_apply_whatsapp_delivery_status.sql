create or replace function private.whatsapp_delivery_rank(p_status text)
returns integer
language sql
immutable
security invoker
set search_path = ''
as $fn$
  select case p_status
    when 'sent' then 1
    when 'failed' then 2
    when 'delivered' then 3
    when 'read' then 4
    else 0
  end
$fn$;

revoke all on function private.whatsapp_delivery_rank(text) from public, anon, authenticated;
grant execute on function private.whatsapp_delivery_rank(text) to service_role;

create or replace function public.apply_whatsapp_delivery_status(
  p_waba_id text,
  p_phone_number_id text,
  p_external_message_id text,
  p_status text,
  p_occurred_at timestamptz,
  p_callback_id uuid default null,
  p_error_code text default null
)
returns void
language plpgsql
security invoker
set search_path = ''
as $fn$
declare
  v_unit_id bigint;
  v_rank integer := private.whatsapp_delivery_rank(p_status);
begin
  if v_rank = 0 or p_occurred_at is null
    or p_external_message_id is null or length(p_external_message_id) > 506
    or p_external_message_id !~ '^wamid[.][A-Za-z0-9_+=/.-]+$'
    or p_waba_id is null or p_phone_number_id is null then
    return;
  end if;

  select case when count(*) = 1 then min(u.id) end into v_unit_id
  from public.integration_connections c
  join public.units u on u.id = c.unit_id
  where c.provider = 'whatsapp' and u.is_active
    and c.non_secret_config->>'waba_id' = p_waba_id
    and c.non_secret_config->>'phone_number_id' = p_phone_number_id;

  if v_unit_id is null then
    return;
  end if;

  -- A signed callback can arrive before the HTTP send result stores the WAMID.
  -- Bind the test UUID only for the same unit/sender and a compatible message ID.
  update private.whatsapp_reminder_internal_tests t
  set external_message_id = p_external_message_id,
      status = p_status,
      provider_at = case when t.status = p_status then least(t.provider_at, p_occurred_at) else p_occurred_at end,
      error_code = case when p_status = 'failed' then coalesce(p_error_code, t.error_code) end,
      updated_at = now()
  where t.unit_id = v_unit_id
    and t.waba_id = p_waba_id
    and t.phone_number_id = p_phone_number_id
    and (t.external_message_id = p_external_message_id or t.external_message_id is null)
    and (t.id = p_callback_id or (p_callback_id is null and t.external_message_id = p_external_message_id))
    and t.status in ('submitting', 'accepted', 'unconfirmed', 'sent', 'failed', 'delivered', 'read')
    and private.whatsapp_delivery_rank(t.status) <= v_rank
    and (t.status <> p_status or t.external_message_id is null
      or t.provider_at is null or p_occurred_at < t.provider_at
      or (p_status = 'failed' and p_error_code is not null and t.error_code is distinct from p_error_code));

  if found then
    return;
  end if;

  -- Legacy patient messages carry no opaque ID and keep their per-stage timestamps.
  update public.message_events m
  set status = case when private.whatsapp_delivery_rank(m.status) <= v_rank then p_status else m.status end,
      sent_at = case when p_status = 'sent' then least(m.sent_at, p_occurred_at) else m.sent_at end,
      delivered_at = case when p_status = 'delivered' then least(m.delivered_at, p_occurred_at) else m.delivered_at end,
      read_at = case when p_status = 'read' then least(m.read_at, p_occurred_at) else m.read_at end,
      failed_at = case when p_status = 'failed' and private.whatsapp_delivery_rank(m.status) <= v_rank
        then least(m.failed_at, p_occurred_at) else m.failed_at end,
      last_error = case
        when p_status = 'failed' and private.whatsapp_delivery_rank(m.status) <= v_rank then
          case when p_error_code is not null then concat('WhatsApp: ', p_error_code)
            else coalesce(m.last_error, 'Falha informada pelo WhatsApp.') end
        when p_status in ('delivered', 'read') then null
        else m.last_error
      end,
      updated_at = now()
  where m.unit_id = v_unit_id and m.channel = 'whatsapp'
    and m.external_message_id = p_external_message_id
    and m.status in ('scheduled', 'processing', 'sent', 'failed', 'delivered', 'read')
    and ((m.status <> p_status and private.whatsapp_delivery_rank(m.status) < v_rank)
      or (p_status = 'sent' and (m.sent_at is null or p_occurred_at < m.sent_at))
      or (p_status = 'delivered' and (m.delivered_at is null or p_occurred_at < m.delivered_at))
      or (p_status = 'read' and (m.read_at is null or p_occurred_at < m.read_at))
      or (p_status = 'failed' and private.whatsapp_delivery_rank(m.status) <= v_rank
        and (m.failed_at is null or p_occurred_at < m.failed_at)));
end;
$fn$;

revoke all on function public.apply_whatsapp_delivery_status(text, text, text, text, timestamptz, uuid, text)
from public, anon, authenticated;
grant execute on function public.apply_whatsapp_delivery_status(text, text, text, text, timestamptz, uuid, text)
to service_role;
