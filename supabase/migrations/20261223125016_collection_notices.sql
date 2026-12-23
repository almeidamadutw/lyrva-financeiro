-- Manual records only. No dispatch, provider integration or scheduled actions.
create table if not exists private.collection_notice_events (
  id bigint generated always as identity primary key,
  unit_id bigint not null references public.units(id),
  patient_id bigint not null references public.patients(id),
  case_id bigint not null,
  case_ids bigint[] not null check (case_id = any(case_ids)),
  kind text not null,
  channel text,
  note text not null check (length(note) <= 1000),
  actor_id uuid not null,
  author text not null,
  occurred_at timestamptz not null default clock_timestamp(),
  foreign key (case_id, unit_id) references public.collection_cases(id, unit_id),
  check (
    (channel is null and kind in ('ar_pending', 'protest_pending', 'protest_sent', 'protested'))
    or (channel is not null and channel in ('whatsapp_sorocaba', 'whatsapp_salto', 'email', 'physical')
      and kind in ('sent', 'no_reply', 'seen', 'unreachable', 'replied'))
  )
);
create index if not exists collection_notice_patient_idx
  on private.collection_notice_events(unit_id, patient_id, id);
alter table private.collection_notice_events enable row level security;
revoke all on private.collection_notice_events from public, anon, authenticated;
revoke all on sequence private.collection_notice_events_id_seq from public, anon, authenticated;

-- Same overdue population as collection_portfolio_page. Restrict lookups to a
-- single patient and unit. Waiting for D+3 does not remove a title from the debt.
create or replace function private.notice_open_cases(p_unit bigint, p_patient bigint)
returns bigint[] language sql stable security invoker set search_path = ''
as $$
  select coalesce(array_agg(cc.id order by cc.id), '{}'::bigint[])
  from public.patient_units pu
  join public.collection_cases cc on cc.patient_unit_id = pu.id and cc.unit_id = pu.unit_id
    and cc.status not in ('paid', 'closed')
  join public.installments i on i.id = cc.installment_id and i.unit_id = cc.unit_id
    and i.source = 'clinicorp' and i.clinicorp_source_state = 'open'
    and i.status not in ('paid', 'cancelled', 'refunded') and i.expected_amount > i.paid_amount
    and i.due_date < (now() at time zone 'America/Sao_Paulo')::date
  join public.payment_plans pp on pp.id = i.payment_plan_id and pp.unit_id = i.unit_id
    and pp.patient_unit_id = pu.id and pp.source = 'clinicorp' and pp.status = 'active'
    and pp.archived_at is null
    and (pp.payment_method = 'boleto' or private.clinicorp_verified_open_boleto_installment(i.id))
  where pu.unit_id = p_unit and pu.patient_id = p_patient
    and pu.is_active and pu.settled_at is null and pu.clinicorp_patient_id is not null;
$$;
revoke all on function private.notice_open_cases(bigint, bigint) from public, anon, authenticated;

create or replace function private.collection_notices(p_unit_code text)
returns jsonb language plpgsql stable security definer set search_path = '' set statement_timeout = '10s'
as $$
declare
  v_units bigint[];
  v_result jsonb;
begin
  select array_agg(u.id) into v_units from public.units u
  where u.is_active and private.has_unit_access(u.id)
    and (p_unit_code is null or p_unit_code in ('', 'todas') or u.code = p_unit_code)
    and exists (select from public.profiles pr where pr.user_id = (select auth.uid()) and pr.is_active
      and pr.role in ('membro', 'gestora', 'ceo') and pr.operational_area is distinct from 'support');
  if v_units is null then
    raise exception 'Sem acesso à unidade solicitada.' using errcode = '42501';
  end if;
  with patients as (
    select distinct e.unit_id, e.patient_id from private.collection_notice_events e
    where e.unit_id = any(v_units)
  ), active as materialized (
    select p.*, private.notice_open_cases(p.unit_id, p.patient_id) as cases from patients p
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', e.id, 'unit_id', e.unit_id, 'patient_id', e.patient_id, 'case_id', e.case_id,
    'kind', e.kind, 'channel', e.channel, 'note', e.note, 'author', e.author,
    'occurred_at', e.occurred_at
  ) order by e.id), '[]'::jsonb) into v_result
  from active a join private.collection_notice_events e
    on e.unit_id = a.unit_id and e.patient_id = a.patient_id and e.case_ids && a.cases
  where cardinality(a.cases) >= 2;
  return v_result;
end;
$$;

create or replace function private.record_collection_notice(
  p_case_id bigint, p_kind text, p_channel text, p_note text, p_revision bigint
) returns bigint language plpgsql security definer set search_path = '' set lock_timeout = '4s'
as $$
declare
  v_actor uuid := auth.uid();
  v_author text;
  v_unit bigint;
  v_patient bigint;
  v_cases bigint[];
  v_case public.collection_cases%rowtype;
  v_note text := btrim(coalesce(p_note, ''));
  v_revision bigint;
  v_channels jsonb;
  v_seen boolean;
  v_replied boolean;
  v_protest text;
  v_prior text;
  v_id bigint;
begin
  select pr.full_name, cc.unit_id, pu.patient_id into v_author, v_unit, v_patient
  from public.collection_cases cc
  join public.patient_units pu on pu.id = cc.patient_unit_id and pu.unit_id = cc.unit_id
  join public.units u on u.id = cc.unit_id and u.is_active
  join public.profiles pr on pr.user_id = v_actor and pr.is_active
    and pr.role in ('membro', 'gestora', 'ceo') and pr.operational_area is distinct from 'support'
  where cc.id = p_case_id and private.has_unit_access(cc.unit_id)
    and private.current_user_can_manage_collections(cc.unit_id);
  if not found then
    raise exception 'Caso indisponível para este acesso.' using errcode = '42501';
  end if;
  if p_kind is null or length(v_note) > 1000 or
    not ((p_channel is null and p_kind in ('ar_pending', 'protest_pending', 'protest_sent', 'protested'))
      or (p_channel is not null and p_channel in ('whatsapp_sorocaba', 'whatsapp_salto', 'email', 'physical')
        and p_kind in ('sent', 'unreachable', 'no_reply', 'seen', 'replied'))) then
    raise exception 'Confira o evento, o canal e a observação.' using errcode = '22023';
  end if;

  -- Serialize tabs and operators even when they opened different titles.
  perform pg_advisory_xact_lock(hashtextextended('notice:' || v_unit || ':' || v_patient, 0));
  select cc.* into v_case from public.collection_cases cc where cc.id = p_case_id and cc.unit_id = v_unit for update;
  v_cases := private.notice_open_cases(v_unit, v_patient);
  if cardinality(v_cases) < 2 or not (p_case_id = any(v_cases))
    or v_case.eligible_at > (now() at time zone 'America/Sao_Paulo')::date
    or not private.is_clinicorp_case_verified(p_case_id, interval '5 minutes') then
    raise exception 'Confira a carteira, o prazo e o boleto no Clinicorp antes de registrar.' using errcode = '55000';
  end if;

  -- AR follows the patient's open debt. A protest follows only its own title.
  select coalesce(max(e.id), 0),
    coalesce(jsonb_object_agg(e.channel, e.kind order by e.id) filter (where e.channel is not null), '{}'),
    coalesce(bool_or(e.kind = 'seen'), false), coalesce(bool_or(e.kind = 'replied'), false),
    (array_agg(e.kind order by e.id desc) filter (where e.case_id = p_case_id and
      e.kind in ('protest_pending', 'protest_sent', 'protested')))[1]
  into v_revision, v_channels, v_seen, v_replied, v_protest
  from private.collection_notice_events e
  where e.unit_id = v_unit and e.patient_id = v_patient and e.case_ids && v_cases;
  if p_revision is distinct from v_revision then
    raise exception 'Outro registro alterou a ficha. Atualize antes de continuar.' using errcode = '40001';
  end if;

  if p_kind = 'ar_pending' then
    if v_revision <> 0 then
      raise exception 'Já há um registro de AR para esta dívida.' using errcode = '22023';
    end if;
  elsif p_channel is not null then
    v_prior := v_channels ->> p_channel;
    if p_kind in ('sent', 'unreachable') then
      if v_prior is not null or v_seen or v_replied then
        raise exception 'Já houve tentativa neste canal, visualização ou resposta.' using errcode = '22023';
      end if;
      if p_channel = 'physical' and (p_kind <> 'sent' or exists (
        select from unnest(array['whatsapp_sorocaba', 'whatsapp_salto', 'email']) as digital(channel)
        where coalesce(v_channels ->> digital.channel, '') not in ('unreachable', 'no_reply')
      )) then
        raise exception 'Registre a falha de cada WhatsApp e do e-mail antes da carta física.' using errcode = '22023';
      end if;
    elsif not coalesce(
      (p_kind = 'no_reply' and v_prior = 'sent')
      or (p_kind = 'seen' and p_channel in ('whatsapp_sorocaba', 'whatsapp_salto')
        and v_prior in ('sent', 'no_reply'))
      or (p_kind = 'replied' and v_prior in ('sent', 'no_reply', 'seen')), false
    ) then
      raise exception 'Confira o último registro deste canal.' using errcode = '22023';
    end if;
  else
    if v_case.status = 'protested' or v_case.protested_at is not null or v_replied
      or not (v_seen or (v_channels ->> 'physical') is not distinct from 'no_reply') then
      raise exception 'Protesto indisponível. Confira o AR, as respostas e a situação do boleto.' using errcode = '22023';
    end if;
    if (p_kind = 'protest_pending' and v_protest is not null)
      or (p_kind = 'protest_sent' and v_protest is distinct from 'protest_pending')
      or (p_kind = 'protested' and v_protest is distinct from 'protest_sent') then
      raise exception 'Confira a etapa do protesto deste boleto.' using errcode = '22023';
    end if;
    v_cases := array[p_case_id];
  end if;

  insert into private.collection_notice_events(unit_id, patient_id, case_id, case_ids, kind, channel, note, actor_id, author)
  values (v_unit, v_patient, p_case_id, v_cases, p_kind, p_channel, v_note, v_actor, v_author)
  returning id into v_id;
  if p_kind = 'protested' then
    perform public.register_collection_interaction(p_case_id, 'protest',
      rtrim('Protesto confirmado manualmente. ' || v_note), null, 'system');
  end if;
  return v_id;
end;
$$;

create or replace function public.get_collection_notices(p_unit_code text)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select private.collection_notices(p_unit_code); $$;
create or replace function public.record_collection_notice(
  p_case_id bigint, p_kind text, p_channel text, p_note text, p_revision bigint
) returns bigint language sql volatile security invoker set search_path = ''
as $$ select private.record_collection_notice(p_case_id, p_kind, p_channel, p_note, p_revision); $$;

revoke all on function private.collection_notices(text), public.get_collection_notices(text),
  private.record_collection_notice(bigint, text, text, text, bigint),
  public.record_collection_notice(bigint, text, text, text, bigint) from public, anon, authenticated;
grant execute on function private.collection_notices(text), public.get_collection_notices(text),
  private.record_collection_notice(bigint, text, text, text, bigint),
  public.record_collection_notice(bigint, text, text, text, bigint) to authenticated;
