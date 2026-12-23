set local lock_timeout = '4s';

-- The directory credential is verified in a non-exposed schema. The API
-- can execute just the aggregate, never query the underlying histories.
create schema if not exists lyvra_metrics;
revoke all on schema lyvra_metrics from public, anon, authenticated, service_role;
grant usage on schema lyvra_metrics to anon;

-- Financial tasks have an assignee but no completion actor. Capture only
-- explicit user completions, never task changes caused by other routines.
create table if not exists lyvra_metrics.completed_tasks (
  task_id bigint primary key,
  unit_id bigint not null,
  actor uuid not null,
  happened timestamptz not null default statement_timestamp()
);
alter table lyvra_metrics.completed_tasks enable row level security;
revoke all on lyvra_metrics.completed_tasks from public, anon, authenticated, service_role;
create index if not exists completed_tasks_period on lyvra_metrics.completed_tasks (happened, actor, unit_id);

create or replace function lyvra_metrics.capture_task() returns trigger
language plpgsql security definer set search_path = '' as $$
declare actor_id uuid := auth.uid();
begin
  if actor_id is not null and new.unit_id is not null
    and current_setting('request.method',true) = 'PATCH'
    and current_setting('request.path',true) in ('/financial_tasks','/rest/v1/financial_tasks') then
    insert into lyvra_metrics.completed_tasks(task_id,unit_id,actor)
      values (new.id,new.unit_id,actor_id) on conflict (task_id) do nothing;
  end if;
  return new;
end;
$$;
revoke all on function lyvra_metrics.capture_task() from public, anon, authenticated, service_role;
create or replace trigger lyvra_metrics_complete after update of status on public.financial_tasks
  for each row when (new.status = 'completed' and old.status is distinct from new.status)
  execute function lyvra_metrics.capture_task();

create or replace function lyvra_metrics.daily(
  p_app text,p_token text,p_units text[],p_subjects uuid[],p_from date,p_until date
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  starts timestamptz;
  ends timestamptz;
begin
  if p_app is distinct from 'lyvra' or p_token is null or octet_length(p_token) <> 43
    or p_token !~ '^[A-Za-z0-9_-]{43}$' then
    raise exception using errcode = 'PT403', message = 'Consulta não autorizada.';
  end if;
  if not exists (select from hub_legacy_directory.credentials c where c.app = p_app
    and c.token_hash = encode(sha256(convert_to(p_token,'UTF8')),'hex')) then
    raise exception using errcode = 'PT403', message = 'Consulta não autorizada.';
  end if;
  if p_from is null or p_until is null or not isfinite(p_from) or not isfinite(p_until)
    or p_until - p_from not between 1 and 31
    or coalesce(cardinality(p_subjects),0) not between 1 and 500
    or coalesce(cardinality(p_units),0) not between 1 and 2
    or not (p_units <@ array['sorocaba','salto']) then
    raise exception using errcode = '22023', message = 'Confira período, equipe e unidades.';
  end if;
  starts := p_from::timestamp at time zone 'America/Sao_Paulo';
  ends := p_until::timestamp at time zone 'America/Sao_Paulo';

  return (
    with events(actor,unit_id,stamp,action) as (
      select i.performed_by, i.unit_id, i.occurred_at,
        case i.outcome
          when 'no_contact' then 'Tentativa sem contato'
          when 'promise' then 'Promessa registrada'
          when 'negotiation' then 'Negociação registrada'
          when 'renegotiated' then 'Renegociação concluída'
          when 'payment' then 'Pagamento registrado na cobrança'
          when 'payment_reported' then 'Pagamento informado'
          when 'protest' then 'Protesto registrado'
          else 'Contato de cobrança registrado' end
      from public.collection_interactions i
      where i.channel <> 'system'
        -- A modern agreement generates one interaction per title. Count
        -- its single close below. Only legacy interactions lack a close.
        and (i.outcome <> 'renegotiated' or exists (
          select from private.ra_events h where h.action='history' and h.details->>'interaction'=i.id::text))
      union all
      select e.actor,r.unit_id,e.happened,
        case e.action when 'close' then 'Renegociação concluída'
          when 'link' then 'Boletos vinculados ao acordo'
          when 'manual' then 'Baixa de acordo registrada'
          when 'undo' then 'Baixa de acordo revista'
          else 'Indício de acordo descartado' end
      from private.ra_events e join private.ra_records r on r.id=e.agreement
      where e.action in ('close','link','manual','undo','dismiss')
      union all
      select actor_id,unit_id,occurred_at,
        case when kind like 'protest%' then 'Protesto atualizado' else 'Carta de AR atualizada' end
      from private.collection_notice_events
      union all
      select e.actor,c.unit_id,e.changed_at,
        case when e.field='contract' then 'Contrato conferido' else 'Checkout atualizado' end
      from private.checkout_events e join private.checkout_estimates c on c.id=e.estimate_id
      union all
      select (snapshot->>'updated_by')::uuid,(snapshot->>'unit_id')::bigint,(snapshot->>'updated_at')::timestamptz,
        case when revision=1 then 'Distrato cadastrado' else 'Distrato atualizado' end
      from private.patient_termination_history
      union all
      select sent_by,unit_id,sent_at,'Envio de nota fiscal registrado' from private.invoice_deliveries
      union all
      select approved_by,unit_id,approved_at,'Pagador do lembrete aprovado' from private.payment_reminder_payer_approvals
      union all
      select (snapshot->>'updated_by')::uuid,unit_id,occurred_at,
        case when snapshot->>'approval_event'='approved' then 'Diária aprovada'
          when snapshot->>'signature_event'='tablet_signed' then 'Assinatura registrada'
          when snapshot->>'status'='paid' then 'Pagamento de diária registrado'
          else 'Diária atualizada' end
      from public.professional_attendance_history
      union all
      select created_by,unit_id,created_at,'Regra de diária cadastrada' from public.professional_pay_rules
      union all
      select created_by,unit_id,created_at,'Paciente cadastrado' from public.patient_units where source='manual'
      union all
      select requested_by,unit_id,requested_at,'Baixa solicitada' from public.clinicorp_settlement_requests
      union all
      select actor,unit_id,happened,'Tarefa concluída' from lyvra_metrics.completed_tasks
    ), daily as (
      select (e.stamp at time zone 'America/Sao_Paulo')::date as day,e.actor as subject,
        case u.code when 'salto_de_pirapora' then 'salto' else u.code end as unit,
        e.action,count(*) as count,max(e.stamp) as "lastAt"
      from events e
      join public.units u on u.id=e.unit_id and u.is_active
      join public.profile_units pu on pu.user_id=e.actor and pu.unit_id=e.unit_id
      join public.profiles p on p.user_id=e.actor and p.is_active
      where e.stamp >= starts and e.stamp < ends
        and e.actor=any(p_subjects) and p.role in ('membro','gestora','ceo')
        and p.operational_area is distinct from 'support'
        and (case u.code when 'salto_de_pirapora' then 'salto' else u.code end)=any(p_units)
      group by 1,2,3,4
    )
    select coalesce(jsonb_agg(to_jsonb(d) order by d.day,d.subject,d.unit,d.action),'[]'::jsonb) from daily d
  );
end;
$$;
create or replace function public.hub_team_metrics(
  p_app text,p_token text,p_units text[],p_subjects uuid[],p_from date,p_until date
) returns jsonb language sql stable security invoker set search_path = '' as $$
  select lyvra_metrics.daily(p_app,p_token,p_units,p_subjects,p_from,p_until);
$$;
revoke all on function lyvra_metrics.daily(text,text,text[],uuid[],date,date),
  public.hub_team_metrics(text,text,text[],uuid[],date,date) from public,anon,authenticated,service_role;
grant execute on function lyvra_metrics.daily(text,text,text[],uuid[],date,date),
  public.hub_team_metrics(text,text,text[],uuid[],date,date) to anon;
notify pgrst, 'reload schema';
