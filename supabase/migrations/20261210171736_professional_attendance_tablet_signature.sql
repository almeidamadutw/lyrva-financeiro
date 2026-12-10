alter table public.professional_attendance
  add column tablet_signed_at timestamptz,
  add constraint professional_attendance_tablet_signature_check
    check (tablet_signed_at is null or professional_signed);

create table private.professional_attendance_signatures (
  unit_id bigint not null,
  attendance_id bigint not null,
  signature_png bytea not null check (octet_length(signature_png) between 45 and 262144),
  recorded_by uuid not null,
  recorded_at timestamptz not null,
  primary key (unit_id, attendance_id),
  foreign key (unit_id, attendance_id) references public.professional_attendance (unit_id, id)
);

alter table private.professional_attendance_signatures enable row level security;
revoke all on private.professional_attendance_signatures from public, anon, authenticated;

-- Os lançamentos manuais antigos ainda podem enviar a caixa de assinatura desmarcada.
create function private.preserve_professional_attendance_tablet_signature()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.tablet_signed_at is not null then
    new.professional_signed := true;
  end if;
  return new;
end;
$$;

create trigger professional_attendance_tablet_signature_guard
before update of professional_signed on public.professional_attendance
for each row execute function private.preserve_professional_attendance_tablet_signature();

create function public.record_professional_attendance_signature(
  p_unit_id bigint,
  p_professional_id bigint,
  p_work_date date,
  p_signature_data_url text
)
returns public.professional_attendance
language plpgsql security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_recorded_at timestamptz := statement_timestamp();
  v_prefix constant text := 'data:image/png;base64,';
  v_signature bytea;
  v_row public.professional_attendance%rowtype;
  v_rule public.professional_pay_rules%rowtype;
  v_service_kind text;
begin
  if private.can_manage_professional_pay(p_unit_id) is not true then
    raise exception 'Você não tem acesso às diárias desta unidade.' using errcode = '42501';
  end if;
  if p_work_date is distinct from (v_recorded_at at time zone 'America/Sao_Paulo')::date then
    raise exception 'A assinatura no tablet só pode ser registrada no dia do comparecimento.';
  end if;

  -- A mesma trava serializa lançamento, assinatura, aprovação, regra e arquivamento.
  perform 1 from public.professional_pay_profiles
  where unit_id = p_unit_id and id = p_professional_id and archived_at is null
  for update;
  if not found then
    raise exception 'Selecione um profissional ativo desta unidade.';
  end if;

  select * into v_row from public.professional_attendance
  where unit_id = p_unit_id and professional_id = p_professional_id and work_date = p_work_date;
  if v_row.status = 'cancelled' then
    raise exception 'Reabra a diária cancelada antes de registrar a assinatura.';
  end if;
  if v_row.tablet_signed_at is not null then
    return v_row;
  end if;
  if v_row.status in ('validated', 'paid') then
    raise exception 'A diária já foi validada.';
  end if;

  if p_signature_data_url is null
    or octet_length(p_signature_data_url) > 349550
    or left(p_signature_data_url, length(v_prefix)) <> v_prefix then
    raise exception 'A assinatura deve ser uma imagem PNG válida.' using errcode = '22023';
  end if;
  v_signature := decode(substr(p_signature_data_url, length(v_prefix) + 1), 'base64');
  if octet_length(v_signature) not between 45 and 262144
    or substring(v_signature for 16) <> decode('89504e470d0a1a0a0000000d49484452', 'hex')
    or substring(v_signature from 17 for 4) not between decode('00000001', 'hex') and decode('00000400', 'hex')
    or substring(v_signature from 21 for 4) not between decode('00000001', 'hex') and decode('00000400', 'hex')
    or substring(v_signature from octet_length(v_signature) - 11) <> decode('0000000049454e44ae426082', 'hex') then
    raise exception 'A assinatura deve ser uma imagem PNG válida.' using errcode = '22023';
  end if;

  if v_row.id is null then
    select * into v_rule from public.professional_pay_rules
    where unit_id = p_unit_id and professional_id = p_professional_id and effective_from <= p_work_date
    order by effective_from desc, id desc limit 1;

    v_service_kind := case
      when v_rule.mode <> 'daily' then v_rule.mode
      when extract(isodow from p_work_date) = 6 and v_rule.saturday_cents is not null then 'saturday'
      else 'daily'
    end;
    insert into public.professional_attendance (
      unit_id, professional_id, work_date, status, service_kind, professional_signed, finance_signed,
      tablet_signed_at, updated_by, updated_at
    ) values (
      p_unit_id, p_professional_id, p_work_date, 'pending', v_service_kind, true, false,
      v_recorded_at, v_actor, v_recorded_at
    ) returning * into v_row;
  else
    update public.professional_attendance
    set professional_signed = true, tablet_signed_at = v_recorded_at,
      updated_by = v_actor, updated_at = v_recorded_at, revision = revision + 1
    where id = v_row.id and unit_id = p_unit_id returning * into v_row;
  end if;

  insert into private.professional_attendance_signatures (unit_id, attendance_id, signature_png, recorded_by, recorded_at)
  values (p_unit_id, v_row.id, v_signature, v_actor, v_recorded_at);

  insert into public.professional_attendance_history (unit_id, attendance_id, actor_name, occurred_at, snapshot)
  select p_unit_id, v_row.id, full_name, v_recorded_at, to_jsonb(v_row) || '{"signature_event":"tablet_signed"}'::jsonb
  from public.profiles where user_id = v_actor;

  return v_row;
end;
$$;

create function public.get_professional_attendance_signature(p_unit_id bigint, p_attendance_id bigint)
returns text
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if private.can_manage_professional_pay(p_unit_id) is not true then
    raise exception 'Você não tem acesso às diárias desta unidade.' using errcode = '42501';
  end if;

  return (
    select 'data:image/png;base64,' || replace(encode(s.signature_png, 'base64'), chr(10), '')
    from private.professional_attendance_signatures s
    where s.unit_id = p_unit_id and s.attendance_id = p_attendance_id
  );
end;
$$;

revoke all on function private.preserve_professional_attendance_tablet_signature(),
  public.record_professional_attendance_signature(bigint, bigint, date, text),
  public.get_professional_attendance_signature(bigint, bigint) from public, anon, authenticated;

grant execute on function public.record_professional_attendance_signature(bigint, bigint, date, text),
  public.get_professional_attendance_signature(bigint, bigint) to authenticated;
