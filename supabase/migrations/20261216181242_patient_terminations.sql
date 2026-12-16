-- Distratos are a manual ledger. No links or triggers into Clinicorp, payments,
-- collection cases, reminders or invoices. Each version includes its entire schedule.
create table if not exists private.patient_terminations (
  id uuid primary key,
  unit_id bigint not null references public.units(id),
  patient_name text not null check (char_length(patient_name) between 1 and 250),
  reason text not null check (char_length(reason) between 1 and 4000),
  cancelled_on date not null,
  signed boolean not null,
  signed_on date,
  direction text not null check (direction in ('receive','refund','none')),
  total_cents integer not null,
  method text,
  parts jsonb not null,
  revision integer not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  updated_by uuid not null,
  check (signed or signed_on is null),
  check (jsonb_typeof(parts) = 'array'),
  check (
    (direction = 'none' and total_cents = 0 and method is null and jsonb_array_length(parts) = 0)
    or (direction <> 'none' and total_cents > 0 and method is not null
      and char_length(method) between 1 and 100 and jsonb_array_length(parts) between 1 and 360)
  )
);
create index if not exists patient_terminations_unit_idx on private.patient_terminations(unit_id, patient_name);

create table if not exists private.patient_termination_history (
  termination_id uuid references private.patient_terminations(id),
  revision integer not null,
  snapshot jsonb not null,
  primary key (termination_id, revision)
);

alter table private.patient_terminations enable row level security;
alter table private.patient_termination_history enable row level security;
revoke all on private.patient_terminations, private.patient_termination_history from public, anon, authenticated;

-- Only the owner functions read the private tables. Every path checks unit and role.
create or replace function private.termination_units()
returns table (id bigint, code text, name text)
language sql stable security invoker set search_path = ''
as $$
  select u.id, u.code::text, u.name::text from public.units u
  where u.is_active and private.has_unit_access(u.id)
    and exists (select 1 from public.profiles p where p.user_id = (select auth.uid())
      and p.is_active and p.role in ('membro','gestora','ceo')
      and p.operational_area is distinct from 'support')
$$;
revoke all on function private.termination_units() from public, anon, authenticated;

create or replace function private.get_patient_terminations(p_unit_code text)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_units jsonb;
  v_ids bigint[];
begin
  select jsonb_agg(to_jsonb(u) order by u.name), array_agg(u.id) into v_units, v_ids
  from private.termination_units() u where p_unit_code is null or u.code = p_unit_code;
  if v_ids is null then
    raise exception using errcode = '42501', message = 'Sem acesso aos distratos desta unidade.';
  end if;
  return jsonb_build_object('units', v_units, 'rows', coalesce((
    select jsonb_agg(to_jsonb(t) - 'updated_by' order by t.patient_name, t.cancelled_on desc, t.id)
    from private.patient_terminations t where t.unit_id = any(v_ids)
  ), '[]'::jsonb));
end;
$$;

create or replace function private.save_patient_termination(p_record jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_row private.patient_terminations;
  v_previous private.patient_terminations;
  v_parts jsonb := '[]';
  v_part jsonb;
  v_sum bigint := 0;
  v_cents integer;
  v_due date;
  v_paid_on date;
  v_paid boolean;
begin
  if v_actor is null or not exists (select 1 from private.termination_units() u where u.id = (p_record->>'unit_id')::bigint) then
    raise exception using errcode = '42501', message = 'Sem acesso aos distratos desta unidade.';
  end if;
  -- Read only the editable fields. Revision, actor and timestamp are enforced here.
  v_row.id := (p_record->>'id')::uuid;
  v_row.unit_id := (p_record->>'unit_id')::bigint;
  v_row.revision := (p_record->>'revision')::integer;
  v_row.patient_name := btrim(p_record->>'patient_name');
  v_row.reason := btrim(p_record->>'reason');
  v_row.cancelled_on := (p_record->>'cancelled_on')::date;
  v_row.signed := (p_record->>'signed')::boolean;
  v_row.signed_on := (p_record->>'signed_on')::date;
  v_row.direction := p_record->>'direction';
  v_row.method := nullif(btrim(p_record->>'method'), '');
  v_row.total_cents := (p_record->>'total_cents')::integer;
  if v_row.id is null or v_row.revision is null or v_row.revision < 0
    or jsonb_typeof(p_record->'patient_name') is distinct from 'string'
    or jsonb_typeof(p_record->'reason') is distinct from 'string'
    or coalesce(v_row.patient_name,'') !~ '[^[:space:]]' or coalesce(v_row.reason,'') !~ '[^[:space:]]'
    or v_row.cancelled_on is null or v_row.cancelled_on not between date '0001-01-01' and v_today
    or jsonb_typeof(p_record->'signed') is distinct from 'boolean'
    or (v_row.signed_on is not null and (not v_row.signed or v_row.signed_on not between date '0001-01-01' and v_today))
    or jsonb_typeof(p_record->'parts') is distinct from 'array'
  then
    raise exception using errcode = '22023', message = 'Confira paciente, motivo, datas e assinatura.';
  end if;
  if v_row.direction is null or v_row.direction not in ('none','receive','refund')
    or (v_row.direction <> 'none' and (jsonb_typeof(p_record->'method') is distinct from 'string'
        or coalesce(v_row.method,'') !~ '[^[:space:]]'))
  then
    raise exception using errcode = '22023', message = 'Confira o tipo de acerto e a forma de pagamento.';
  end if;
  if jsonb_array_length(p_record->'parts') > 360 then
    raise exception using errcode = '22023', message = 'Informe até 360 parcelas.';
  end if;
  for v_part in select value from jsonb_array_elements(p_record->'parts') loop
    v_cents := (v_part->>'cents')::integer;
    v_due := (v_part->>'due_on')::date;
    v_paid_on := (v_part->>'paid_on')::date;
    v_paid := (v_part->>'paid')::boolean;
    if v_cents is null or v_cents <= 0 or jsonb_typeof(v_part->'paid') is distinct from 'boolean'
      or (v_due is not null and v_due not between date '0001-01-01' and date '9999-12-31')
      or (v_paid_on is not null and (not v_paid or v_paid_on not between date '0001-01-01' and v_today))
    then
      raise exception using errcode = '22023', message = 'Confira o valor e as datas de cada parcela.';
    end if;
    v_sum := v_sum + v_cents;
    v_parts := v_parts || jsonb_build_array(jsonb_build_object(
      'cents', v_cents, 'due_on', v_due, 'paid', v_paid, 'paid_on', v_paid_on));
  end loop;
  if v_sum is distinct from v_row.total_cents::bigint then
    raise exception using errcode = '22023', message = 'A soma das parcelas deve ser igual ao total.';
  end if;
  v_row.parts := v_parts;
  v_row.updated_by := v_actor;
  v_row.updated_at := now();

  if v_row.revision = 0 then
    v_row.revision := 1;
    insert into private.patient_terminations select v_row.*
      on conflict (id) do nothing;
    if not found then
      raise exception using errcode = '40001', message = 'Este cadastro já foi enviado. Atualize a lista.';
    end if;
  else
    select * into v_previous from private.patient_terminations
    where id = v_row.id and unit_id = v_row.unit_id and revision = v_row.revision for update;
    if not found then
      raise exception using errcode = '40001', message = 'O distrato mudou. Atualize a lista antes de editar novamente.';
    end if;
    -- A change to the agreement cannot silently move a posted payment.
    if exists (
      select 1 from jsonb_array_elements(v_previous.parts) with ordinality as old_part(item, n)
      where (item->>'paid')::boolean and (
        v_previous.direction <> v_row.direction or v_previous.total_cents <> v_row.total_cents
        or jsonb_array_length(v_previous.parts) <> jsonb_array_length(v_parts)
        or item->'cents' is distinct from (v_parts->(n::integer-1))->'cents')
    ) then
      raise exception using errcode = '22023', message = 'Revise as baixas registradas antes de alterar os valores do acordo.';
    end if;
    update private.patient_terminations t set
      patient_name = v_row.patient_name, reason = v_row.reason, cancelled_on = v_row.cancelled_on,
      signed = v_row.signed, signed_on = v_row.signed_on, direction = v_row.direction,
      total_cents = v_row.total_cents, method = v_row.method, parts = v_parts,
      updated_by = v_actor, updated_at = now(), revision = t.revision + 1
    where t.id = v_row.id and t.unit_id = v_row.unit_id returning t.* into v_row;
  end if;
  insert into private.patient_termination_history(termination_id,revision,snapshot)
    values (v_row.id,v_row.revision,to_jsonb(v_row));
  return to_jsonb(v_row) - 'updated_by';
end;
$$;

create or replace function public.get_patient_terminations(p_unit_code text default null)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select private.get_patient_terminations(p_unit_code); $$;
create or replace function public.save_patient_termination(p_record jsonb)
returns jsonb language sql security invoker set search_path = ''
as $$ select private.save_patient_termination(p_record); $$;

revoke all on function private.get_patient_terminations(text), private.save_patient_termination(jsonb),
  public.get_patient_terminations(text), public.save_patient_termination(jsonb) from public, anon, authenticated;
grant execute on function private.get_patient_terminations(text), private.save_patient_termination(jsonb),
  public.get_patient_terminations(text), public.save_patient_termination(jsonb) to authenticated;
