-- NFS-e delivery evidence records a manual confirmation after fiscal authorization.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'invoice-delivery-proofs', 'invoice-delivery-proofs', false,
  5242880, array['image/png', 'image/jpeg', 'image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create table if not exists private.invoice_deliveries (
  unit_id bigint not null,
  installment_id bigint not null,
  invoice_id text not null check (btrim(invoice_id) <> ''),
  proof_object_id uuid not null unique references storage.objects (id) on delete restrict,
  proof_path text not null unique,
  sent_by uuid not null,
  sent_by_name text not null,
  sent_at timestamptz not null default now(),
  primary key (installment_id, invoice_id),
  foreign key (installment_id, unit_id) references public.installments (id, unit_id) on delete restrict
);

alter table private.invoice_deliveries enable row level security;
revoke all on private.invoice_deliveries from public, anon, authenticated, service_role;

-- Called only by the privileged fiscal routines. The same source predicates as
-- the fiscal queue require a paid boleto and exactly one authorized NFS-e.
create or replace function private.invoice_available_for_delivery(p_installment_id bigint)
returns table (unit_id bigint, invoice_id text)
language sql
stable
security invoker
set search_path = ''
as $function$
  select i.unit_id, min(src.external_id)
  from public.installments i
  join public.payment_plans pp on pp.id = i.payment_plan_id and pp.unit_id = i.unit_id
  join public.patient_units pu on pu.id = pp.patient_unit_id and pu.unit_id = i.unit_id
  left join public.clinicorp_payment_snapshot s
    on s.unit_id = i.unit_id and s.clinicorp_payment_id = i.clinicorp_installment_id
  left join public.payments pay
    on pay.unit_id = i.unit_id and pay.installment_id = i.id
    and pay.clinicorp_payment_id = i.clinicorp_installment_id
    and pay.source = 'clinicorp' and pay.status = 'confirmed'
  join private.clinicorp_inbox src on src.unit_id = i.unit_id and src.entity_type = 'invoice'
    and btrim(src.payload->>'ReferenceId') = i.clinicorp_installment_id
    and btrim(src.payload->>'PatientId') = pu.clinicorp_patient_id
  where i.id = p_installment_id
    and i.source = 'clinicorp' and i.status = 'paid' and i.clinicorp_source_state = 'paid'
    and i.confirmed_at is not null and i.paid_amount > 0 and pp.source = 'clinicorp'
    and pu.clinicorp_patient_id is not null
    and (
      (s.source_presence = 'present' and s.payment_confirmed and not s.cancelled
        and s.clinicorp_patient_id = pu.clinicorp_patient_id and s.payment_form ilike '%boleto%')
      or (s.clinicorp_payment_id is null and pay.payment_method = 'boleto'
        and upper(btrim(pay.raw_data->>'PaymentConfirmed')) = 'X'
        and nullif(btrim(pay.raw_data->>'PatientId'), '') = pu.clinicorp_patient_id)
    )
    and private.normalize_match_text(src.payload->>'Type') = 'nfse'
    and src.external_id = nullif(btrim(src.payload->>'InvoiceId'), '')
    and private.normalize_match_text(src.payload->>'Status') in ('autorized', 'authorized', 'autorizada', 'autorizado')
  group by i.unit_id
  having count(distinct src.external_id) = 1;
$function$;

create or replace function private.invoice_proof_installment(p_path text, p_actor uuid)
returns bigint
language plpgsql
immutable
security invoker
set search_path = ''
as $function$
declare
  v_id text;
begin
  if p_actor is null or split_part(p_path, '/', 1) is distinct from p_actor::text
    or p_path !~ '^[0-9a-f-]{36}/[1-9][0-9]{0,18}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|jpeg|webp)$'
  then
    return null;
  end if;
  v_id := split_part(p_path, '/', 2);
  if pg_input_is_valid(v_id, 'bigint') then
    return v_id::bigint;
  end if;
  return null;
end;
$function$;

create or replace function private.can_read_invoice_delivery(p_unit_id bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select private.has_unit_access(p_unit_id) and exists (
    select 1 from public.profiles p
    where p.user_id = (select auth.uid()) and p.is_active
      and p.role <> 'suporte' and p.operational_area is distinct from 'support'
  );
$function$;

create or replace function private.can_upload_invoice_proof(p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1 from private.invoice_available_for_delivery(
      private.invoice_proof_installment(p_path, (select auth.uid()))
    ) fiscal
    where private.current_user_can_edit_financial_setup(fiscal.unit_id)
  );
$function$;

create or replace function private.can_remove_unregistered_invoice_proof(p_object_id uuid, p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1 from public.installments i
    where i.id = private.invoice_proof_installment(p_path, (select auth.uid()))
      and private.current_user_can_edit_financial_setup(i.unit_id)
  ) and not exists (
    select 1 from private.invoice_deliveries d where d.proof_object_id = p_object_id
  );
$function$;

create or replace function private.can_download_invoice_proof(p_object_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1 from private.invoice_deliveries d
    where d.proof_object_id = p_object_id and private.can_read_invoice_delivery(d.unit_id)
  );
$function$;

revoke all on function private.invoice_available_for_delivery(bigint),
  private.invoice_proof_installment(text, uuid), private.can_read_invoice_delivery(bigint),
  private.can_upload_invoice_proof(text), private.can_remove_unregistered_invoice_proof(uuid, text),
  private.can_download_invoice_proof(uuid) from public, anon, authenticated;
grant execute on function private.can_upload_invoice_proof(text),
  private.can_remove_unregistered_invoice_proof(uuid, text), private.can_download_invoice_proof(uuid) to authenticated;

drop policy if exists invoice_proofs_upload on storage.objects;
create policy invoice_proofs_upload on storage.objects for insert to authenticated
  with check (
    bucket_id = 'invoice-delivery-proofs'
    and owner_id = (select auth.uid())::text
    and private.can_upload_invoice_proof(name)
  );

drop policy if exists invoice_proofs_read on storage.objects;
create policy invoice_proofs_read on storage.objects for select to authenticated
  using (
    bucket_id = 'invoice-delivery-proofs' and (
      private.can_download_invoice_proof(id)
      or (owner_id = (select auth.uid())::text and private.can_remove_unregistered_invoice_proof(id, name))
    )
  );

drop policy if exists invoice_proofs_remove_unregistered on storage.objects;
create policy invoice_proofs_remove_unregistered on storage.objects for delete to authenticated
  using (
    bucket_id = 'invoice-delivery-proofs'
    and owner_id = (select auth.uid())::text
    and private.can_remove_unregistered_invoice_proof(id, name)
  );

create or replace function private.register_invoice_delivery(
  p_installment_id bigint, p_invoice_id text, p_proof_path text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := (select auth.uid());
  v_user_name text;
  v_unit_id bigint;
  v_invoice_id text;
  v_object_id uuid;
  v_delivery private.invoice_deliveries%rowtype;
begin
  select i.unit_id into v_unit_id from public.installments i where i.id = p_installment_id;
  if v_user_id is null or v_unit_id is null or not private.current_user_can_edit_financial_setup(v_unit_id) then
    raise exception using errcode = '42501', message = 'Seu acesso não permite registrar o envio desta nota.';
  end if;

  if p_proof_path is null or private.invoice_proof_installment(p_proof_path, v_user_id) is distinct from p_installment_id then
    raise exception using errcode = '22023', message = 'Anexe o print da nota enviada ao paciente.';
  end if;

  select fiscal.invoice_id into v_invoice_id
  from private.invoice_available_for_delivery(p_installment_id) fiscal
  where fiscal.unit_id = v_unit_id;
  if v_invoice_id is null or v_invoice_id is distinct from p_invoice_id then
    raise exception using errcode = '55000', message = 'A nota precisa da autorização atual no Clinicorp para registrar o envio.';
  end if;

  select o.id into v_object_id from storage.objects o
  where o.bucket_id = 'invoice-delivery-proofs' and o.name = p_proof_path
    and o.owner_id = v_user_id::text
    and (
      (o.metadata->>'mimetype' = 'image/png' and o.name like '%.png')
      or (o.metadata->>'mimetype' = 'image/jpeg' and o.name ~ '\.(jpg|jpeg)$')
      or (o.metadata->>'mimetype' = 'image/webp' and o.name like '%.webp')
    )
    and case when pg_input_is_valid(o.metadata->>'size', 'bigint')
      then (o.metadata->>'size')::bigint between 1 and 5242880 else false end
  for key share;
  if v_object_id is null then
    raise exception using errcode = '22023', message = 'Anexe uma imagem PNG, JPG ou WebP de até 5 MB.';
  end if;

  select p.full_name into v_user_name from public.profiles p where p.user_id = v_user_id;
  insert into private.invoice_deliveries (
    unit_id, installment_id, invoice_id, proof_object_id, proof_path, sent_by, sent_by_name
  ) values (
    v_unit_id, p_installment_id, v_invoice_id, v_object_id, p_proof_path, v_user_id, v_user_name
  )
  on conflict (installment_id, invoice_id) do nothing
  returning * into v_delivery;

  if not found then
    select * into v_delivery from private.invoice_deliveries d
    where d.installment_id = p_installment_id and d.invoice_id = v_invoice_id;
    if v_delivery.proof_object_id is distinct from v_object_id or v_delivery.sent_by is distinct from v_user_id then
      raise exception using errcode = '23505', message = 'O envio desta nota já tem comprovante registrado.';
    end if;
  end if;

  return jsonb_build_object(
    'invoice_id', v_delivery.invoice_id, 'sent_at', v_delivery.sent_at,
    'sent_by_name', v_delivery.sent_by_name, 'proof_path', v_delivery.proof_path
  );
end;
$function$;

create or replace function private.get_invoice_delivery_history(p_installment_id bigint)
returns table (invoice_id text, sent_by_name text, sent_at timestamptz, proof_path text)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_unit_id bigint;
begin
  select i.unit_id into v_unit_id from public.installments i where i.id = p_installment_id;
  if v_unit_id is null or not private.can_read_invoice_delivery(v_unit_id) then
    raise exception using errcode = '42501', message = 'Seu acesso não permite consultar o histórico desta nota.';
  end if;
  return query
  select d.invoice_id, d.sent_by_name, d.sent_at, d.proof_path
  from private.invoice_deliveries d
  where d.unit_id = v_unit_id and d.installment_id = p_installment_id
  order by d.sent_at desc, d.invoice_id;
end;
$function$;

create or replace function public.register_invoice_delivery(
  p_installment_id bigint, p_invoice_id text, p_proof_path text
)
returns jsonb
language sql
volatile
security invoker
set search_path = ''
as $function$
  select private.register_invoice_delivery(p_installment_id, p_invoice_id, p_proof_path);
$function$;

create or replace function public.get_invoice_delivery_history(p_installment_id bigint)
returns table (invoice_id text, sent_by_name text, sent_at timestamptz, proof_path text)
language sql
stable
security invoker
set search_path = ''
as $function$
  select * from private.get_invoice_delivery_history(p_installment_id);
$function$;

revoke all on function private.register_invoice_delivery(bigint, text, text),
  private.get_invoice_delivery_history(bigint), public.register_invoice_delivery(bigint, text, text),
  public.get_invoice_delivery_history(bigint) from public, anon, authenticated;
grant execute on function private.register_invoice_delivery(bigint, text, text),
  private.get_invoice_delivery_history(bigint), public.register_invoice_delivery(bigint, text, text),
  public.get_invoice_delivery_history(bigint) to authenticated;
