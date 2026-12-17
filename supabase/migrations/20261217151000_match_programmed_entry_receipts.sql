-- Read-only bridge. The AVERA worker holds the secret. LYVRA stores only
-- its SHA-256 digest, provisioned separately. No credential in migrations.
set local lock_timeout = '3s';

create table if not exists private.avera_receipts_auth (
  singleton boolean primary key default true check (singleton),
  token_sha256 bytea not null check (octet_length(token_sha256) = 32)
);
alter table private.avera_receipts_auth enable row level security;
revoke all on private.avera_receipts_auth from public, anon, authenticated, service_role;

create or replace function public.match_programmed_entry_receipts(p_items jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  secret text;
  matches jsonb;
begin
  -- PostgREST sends lowercase header names. A publishable key alone cannot
  -- reach the snapshot. Authenticate before parsing the supplied candidates.
  begin
    secret := nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-avera-receipts-key';
  exception when invalid_text_representation then
    raise insufficient_privilege using message = 'Acesso negado.';
  end;
  if secret is null or secret !~ '^[a-fA-F0-9]{64}$' or not exists (
    select 1 from private.avera_receipts_auth
    where singleton and token_sha256 = sha256(convert_to(secret, 'UTF8'))
  ) then
    raise insufficient_privilege using message = 'Acesso negado.';
  end if;

  if jsonb_typeof(p_items) is distinct from 'array' then
    raise invalid_parameter_value using message = 'Lote inválido.';
  end if;
  if jsonb_array_length(p_items) not between 1 and 100 or octet_length(p_items::text) > 65536 then
    raise invalid_parameter_value using message = 'Lote inválido.';
  end if;

  -- A repeated reference or two requests for the same title must never
  -- attribute a single payment twice. IDs stay as text throughout.
  with items as materialized (
    select (j->>'ref')::uuid as ref, j->>'unit' as unit_code, j->>'business' as business,
           j->>'patient' as patient, j->>'treatment' as treatment,
           private.fiscal_clinicorp_day(j->>'due') as due,
           private.fiscal_clinicorp_day(j->>'agreed') as agreed,
           (j->>'cents')::numeric / 100 as amount
    from jsonb_array_elements(p_items) as a(j)
    where j->>'ref' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      and j->>'unit' in ('sorocaba','salto_de_pirapora')
      and jsonb_typeof(j->'business') = 'string' and j->>'business' ~ '^[1-9][0-9]{0,31}$'
      and jsonb_typeof(j->'patient') = 'string' and j->>'patient' ~ '^[1-9][0-9]{0,31}$'
      and jsonb_typeof(j->'treatment') = 'string' and j->>'treatment' ~ '^[1-9][0-9]{0,31}$'
      and j->>'due' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      and j->>'agreed' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      and jsonb_typeof(j->'cents') = 'number' and j->>'cents' ~ '^[1-9][0-9]{0,9}$'
  ), candidates as (
    select i.ref, s.clinicorp_payment_id as payment_id, i.agreed,
      coalesce(private.fiscal_clinicorp_day(s.raw->>'ReceivedDate'),
               private.fiscal_clinicorp_day(s.raw->>'ConfirmedDate')) as paid_on,
      count(*) over (partition by i.ref) as by_ref,
      count(*) over (partition by s.unit_id, s.clinicorp_payment_id) as by_payment
    from items i
    join public.units u on u.code = i.unit_code and u.is_active
    join public.clinicorp_payment_snapshot s
      on s.unit_id = u.id and s.clinicorp_patient_id = i.patient
      and s.due_date = i.due and s.amount = i.amount
    where i.due >= i.agreed and s.source_presence = 'present'
      and s.payment_received and s.payment_confirmed and not s.cancelled
      and s.clinicorp_payment_id ~ '^[1-9][0-9]{0,31}$'
      and s.raw->>'ReceiverBusinessId' = i.business and s.raw->>'TreatmentId' = i.treatment
      and upper(btrim(coalesce(s.raw->>'Canceled',''))) = ''
      and upper(btrim(coalesce(s.raw->>'CancelInstallment',''))) = ''
      and upper(btrim(coalesce(s.raw->>'ExternalStatus',''))) in ('', 'PAID')
      and not exists (
        select 1 from public.payments p
        where p.unit_id = s.unit_id and p.clinicorp_payment_id = s.clinicorp_payment_id
          and p.source = 'clinicorp'
          and (p.reversed_at is not null or p.status in ('reversed','refunded','chargeback') or p.amount <> s.amount)
      )
      and not exists (
        select 1 from public.installments f
        where f.unit_id = s.unit_id and f.clinicorp_installment_id = s.clinicorp_payment_id
          and f.source = 'clinicorp'
          and (f.status in ('cancelled','refunded') or f.expected_amount <> s.amount
            or (f.paid_amount > 0 and f.paid_amount <> s.amount)
            or exists (
              select 1 from public.payments p where p.unit_id = f.unit_id and p.installment_id = f.id
                and p.source = 'clinicorp' and (p.reversed_at is not null or p.status in ('reversed','refunded','chargeback'))
            ))
      )
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'ref', c.ref, 'payment_id', c.payment_id, 'paid_on', to_char(c.paid_on, 'YYYY-MM-DD')
  ) order by c.ref), '[]'::jsonb) into matches
  from candidates c
  where c.by_ref = 1 and c.by_payment = 1
    and c.paid_on between c.agreed and (now() at time zone 'America/Sao_Paulo')::date
    and (select count(distinct ref) from items) = jsonb_array_length(p_items);
  return matches;
end;
$$;

revoke all on function public.match_programmed_entry_receipts(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.match_programmed_entry_receipts(jsonb) to anon;
notify pgrst, 'reload schema';
