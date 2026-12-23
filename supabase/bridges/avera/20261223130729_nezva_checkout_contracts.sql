-- NEZVA -> LYVRA. Send only an existing, manually recorded service-contract
-- status per linked patient and unit. Never infer a contract from an estimate.
set local lock_timeout = '4s';

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'nezva_checkout_key') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'),
      'nezva_checkout_key', 'Dedicated credential for NEZVA contract status in LYVRA');
  end if;
end;
$$;

-- The checkpoint contains no source IDs. A pg_net queue ID is not a delivery
-- receipt. A lost response, timeout or non-success is retried on the next run.
create table if not exists private.nezva_checkout_deliveries (
  subject_key text primary key check (subject_key ~ '^[a-f0-9]{64}$'),
  signed boolean not null,
  source_updated_at timestamptz not null,
  request_id bigint,
  submitted_at timestamptz not null,
  delivered_at timestamptz,
  check ((request_id is null) = (delivered_at is not null))
);
alter table private.nezva_checkout_deliveries enable row level security;
revoke all on private.nezva_checkout_deliveries from public, anon, authenticated, service_role;

create or replace function private.sync_nezva_checkout_contracts()
returns void language plpgsql security invoker set search_path = '' as $$
declare
  credential text;
  batch jsonb;
  queued bigint;
  stamp timestamptz := clock_timestamp();
begin
  if not pg_try_advisory_xact_lock(hashtextextended('nezva:checkout:contracts', 0)) then return; end if;

  update private.nezva_checkout_deliveries d
     set delivered_at = stamp, request_id = null
    from net._http_response r
   where r.id = d.request_id and r.created >= d.submitted_at
     and r.status_code in (200, 204) and r.error_msg is null and r.timed_out is not true;

  select decrypted_secret into strict credential
    from vault.decrypted_secrets where name = 'nezva_checkout_key';
  if credential is null or credential !~ '^[0-9a-f]{64}$' then
    raise exception 'NEZVA_CHECKOUT_KEY_INVALID';
  end if;

  -- Replay acknowledged records once per 24 hours by last dispatch so a
  -- checkout imported later also receives the current chart status.
  -- Resolve native IDs and aliases on every pass, including charts linked
  -- after the document was signed. Match the latest-status tie break of
  -- private.nezva_patient_documents_snapshot. Ignore unlinked native IDs.
  with resolved as materialized (
    select d.clinic_id, c.clinicorp_id as business, d.patient_id,
           private.nezva_file_storage_code(d.clinic_id, d.patient_id) as patient,
           d.signed, d.updated_at
      from private.nezva_patient_document_statuses d
      join public.clinics c on c.id = d.clinic_id
     where d.document_kind = 'serviceContract'
       and c.slug in ('casal-odonto-sorocaba', 'casal-odonto-salto')
       and c.clinicorp_id ~ '^[1-9][0-9]{0,31}$'
       and not exists (select 1 from public.clinics other
                       where other.clinicorp_id = c.clinicorp_id and other.id <> c.id)
  ), latest as (
    select distinct on (clinic_id, patient) business, patient, signed, updated_at
      from resolved where patient ~ '^[1-9][0-9]{0,31}$'
     order by clinic_id, patient, updated_at desc, (patient_id = patient) desc, patient_id
  ), subjects as materialized (
    select encode(sha256(convert_to(credential || ':' || business || ':' || patient, 'utf8')), 'hex') as subject_key,
           signed, updated_at
      from latest
  ), pending as (
    select s.subject_key, s.signed, s.updated_at
      from subjects s left join private.nezva_checkout_deliveries d using (subject_key)
     where d.source_updated_at is distinct from s.updated_at or d.signed is distinct from s.signed
        or (d.delivered_at is null and d.submitted_at <= stamp - interval '9 minutes')
        or (d.delivered_at is not null and d.submitted_at <= stamp - interval '24 hours')
     order by d.submitted_at nulls first, s.updated_at, s.subject_key
     limit 250
  )
  select jsonb_agg(jsonb_build_object('key', subject_key, 'signed', signed, 'at', updated_at)
                   order by subject_key) into batch from pending;
  if batch is null then return; end if;

  select net.http_post(
    url := 'https://mzungwfjrhauyirmjvxi.supabase.co/functions/v1/clinicorp-checkout-sync',
    body := jsonb_build_object('contracts', batch),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-nezva-checkout-key', credential),
    timeout_milliseconds := 20000
  ) into queued;
  if queued is null then raise exception 'NEZVA_CHECKOUT_QUEUE_FAILED'; end if;

  insert into private.nezva_checkout_deliveries
    (subject_key, signed, source_updated_at, request_id, submitted_at)
  select item->>'key', (item->>'signed')::boolean, (item->>'at')::timestamptz, queued, stamp
    from jsonb_array_elements(batch) item
  on conflict (subject_key) do update
    set signed = excluded.signed, source_updated_at = excluded.source_updated_at,
        request_id = excluded.request_id, submitted_at = excluded.submitted_at, delivered_at = null;
end;
$$;
revoke all on function private.sync_nezva_checkout_contracts() from public, anon, authenticated, service_role;

select cron.schedule('nezva-checkout-contracts', '6,16,26,36,46,56 * * * *',
  'select private.sync_nezva_checkout_contracts()');
