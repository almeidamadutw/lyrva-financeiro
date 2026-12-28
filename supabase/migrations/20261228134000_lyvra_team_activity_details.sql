set local lock_timeout = '4s';

-- Preserve one successful manual queue request per actor, task and local day.
-- Scheduled refreshes go directly to the private worker and have no credit.
create table if not exists lyvra_metrics.payment_checks (
  unit_id bigint not null,
  task_id bigint not null,
  actor uuid not null,
  day date not null,
  happened timestamptz not null,
  primary key (unit_id,actor,day,task_id)
);
alter table lyvra_metrics.payment_checks enable row level security;
revoke all on lyvra_metrics.payment_checks from public,anon,authenticated,service_role;

-- Same input, scope, success condition and authenticated-only grant as before.
-- The existing queue still validates role, unit, task, due date and stale data.
create or replace function public.request_reminder_payment_refresh(
  p_task_id bigint, p_unit_code text, p_day date
) returns boolean language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid := auth.uid();
  requested timestamptz := statement_timestamp();
  accepted boolean;
begin
  if actor_id is null or p_task_id is null or p_unit_code is null or p_day is null then return false; end if;
  accepted := private.queue_due_reminder_payments(p_task_id,p_unit_code,p_day) = 1;
  if accepted then
    insert into lyvra_metrics.payment_checks(unit_id,task_id,actor,day,happened)
    select u.id,p_task_id,actor_id,(requested at time zone 'America/Sao_Paulo')::date,requested
    from public.units u where u.code=p_unit_code and u.is_active
    on conflict do nothing;
  end if;
  return accepted;
end;
$$;
revoke all on function public.request_reminder_payment_refresh(bigint,text,date) from public,anon,service_role;
grant execute on function public.request_reminder_payment_refresh(bigint,text,date) to authenticated;

create or replace function lyvra_metrics.daily(
  p_app text,p_token text,p_units text[],p_subjects uuid[],p_from date,p_until date
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  starts timestamptz;
  ends timestamptz;
  legacy_interaction_id bigint;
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

  select last_id into strict legacy_interaction_id from lyvra_metrics.collection_cutoff;
  return (
    with contacts(actor,unit_id,stamp,area,action,outcome,channel) as (
      select i.performed_by, i.unit_id, i.occurred_at,
        case i.outcome when 'protest' then 'Protestos'
          when 'renegotiated' then 'Renegociações' else 'Cobrança' end,
        case i.outcome
          when 'no_contact' then 'Tentativa sem contato'
          when 'promise' then 'Promessa registrada'
          when 'negotiation' then 'Negociação registrada'
          when 'renegotiated' then 'Renegociação concluída'
          when 'payment' then 'Pagamento registrado na cobrança'
          when 'payment_reported' then 'Pagamento informado'
          when 'protest' then 'Protesto registrado'
          when 'note' then 'Observação de cobrança registrada'
          else 'Contato de cobrança registrado' end,
        case i.outcome when 'contact' then 'conversa_realizada' when 'no_contact' then 'sem_resposta'
          when 'promise' then 'promessa' when 'negotiation' then 'negociacao'
          when 'renegotiated' then 'renegociado' when 'payment' then 'pagamento'
          when 'payment_reported' then 'pagamento_informado' end,
        -- The previous form defaulted to call. Never infer a channel from that value.
        case when i.id > legacy_interaction_id and i.outcome in
          ('contact','no_contact','promise','negotiation','payment','payment_reported') then
          case i.channel when 'call' then 'ligacao' when 'whatsapp' then 'whatsapp'
            when 'email' then 'email' when 'in_person' then 'presencial' end end
      from public.collection_interactions i
      where (i.channel <> 'system' or (
        -- Manual protests are not phone calls. The AR workflow also writes
        -- a system mirror, but its original notice is already counted below.
        i.id > legacy_interaction_id and i.outcome='protest' and i.performed_by is not null
        and not exists (
          select from private.collection_notice_events n
          where n.unit_id=i.unit_id and n.case_id=i.collection_case_id and n.kind='protested'
        )
      ))
        -- A modern agreement generates one interaction per title. Count
        -- its single close below. Only legacy interactions lack a close.
        and (i.outcome <> 'renegotiated' or exists (
          select from private.ra_events h where h.action='history' and h.details->>'interaction'=i.id::text))
      union all
      select e.actor,r.unit_id,e.happened,'Renegociações',
        case e.action when 'close' then 'Renegociação concluída'
          when 'link' then 'Boletos vinculados ao acordo'
          when 'manual' then 'Baixa de acordo registrada'
          when 'undo' then 'Baixa de acordo revista'
          else 'Indício de acordo descartado' end,
        case when e.action='close' then 'renegociado' end,null
      from private.ra_events e join private.ra_records r on r.id=e.agreement
      where e.action in ('close','link','manual','undo','dismiss')
      union all
      select n.actor_id,n.unit_id,n.occurred_at,
        case when n.kind like 'protest%' then 'Protestos' else 'Cartas de AR' end,
        case n.kind when 'ar_pending' then 'Carta de AR preparada'
          when 'sent' then 'Envio de carta de AR registrado'
          when 'no_reply' then 'Carta de AR sem resposta'
          when 'seen' then 'Visualização de carta de AR registrada'
          when 'unreachable' then 'Canal indisponível para carta de AR'
          when 'replied' then 'Resposta à carta de AR registrada'
          when 'protest_pending' then 'Protesto pendente'
          when 'protest_sent' then 'Protesto encaminhado'
          when 'protested' then 'Protesto confirmado' end,
        case n.kind when 'sent' then 'mensagem_enviada' when 'no_reply' then 'sem_resposta'
          when 'replied' then 'conversa_realizada' when 'seen' then 'visualizado'
          when 'unreachable' then 'sem_contato' end,
        case n.channel when 'whatsapp_sorocaba' then 'whatsapp' when 'whatsapp_salto' then 'whatsapp'
          when 'email' then 'email' when 'physical' then 'carta_ar' end
      from private.collection_notice_events n
      union all
      -- One consented manual request, independent of subsequent status callbacks.
      -- Internal tests use another table. Daily campaigns have no operator.
      select requested_by,unit_id,created_at,'Lembretes','Envio manual de lembrete solicitado',null,'whatsapp'
      from private.payment_reminder_dispatches
      where dispatch_origin='pilot' and requested_by is not null and opt_in_confirmed_at is not null
        and daily_authorization_id is null and fallback_for is null
    ), work(actor,unit_id,stamp,area,action) as (
      select e.actor,c.unit_id,e.changed_at,
        case when e.field='contract' then 'Contratos' else 'Checkouts' end,
        case when e.field='contract' then case e.new_value
          when 'signed' then 'Contrato marcado como assinado'
          when 'pending' then 'Contrato marcado como pendente'
          else 'Contrato em conferência' end
        else case e.new_value when 'closed' then 'Checkout fechado'
          when 'open' then 'Checkout em aberto' else 'Checkout em conferência' end end
      from private.checkout_events e join private.checkout_estimates c on c.id=e.estimate_id
      union all
      select (snapshot->>'updated_by')::uuid,(snapshot->>'unit_id')::bigint,(snapshot->>'updated_at')::timestamptz,
        'Distratos',case when revision=1 then 'Distrato cadastrado' else 'Distrato atualizado' end
      from private.patient_termination_history
      union all
      select sent_by,unit_id,sent_at,'Notas fiscais','Envio de nota fiscal registrado' from private.invoice_deliveries
      union all
      select approved_by,unit_id,approved_at,'Lembretes','Pagador do lembrete aprovado' from private.payment_reminder_payer_approvals
      union all
      select actor,unit_id,happened,'Lembretes','Atualização de pagamento solicitada'
      from lyvra_metrics.payment_checks
      union all
      select (snapshot->>'updated_by')::uuid,unit_id,occurred_at,'Diárias',
        case when snapshot->>'approval_event'='approved' then 'Diária aprovada'
          when snapshot->>'signature_event'='tablet_signed' then 'Assinatura registrada'
          when snapshot->>'status'='paid' then 'Pagamento de diária registrado'
          when snapshot->>'status'='validated' then 'Diária validada'
          when snapshot->>'status'='cancelled' then 'Diária cancelada'
          else 'Diária atualizada' end
      from public.professional_attendance_history
      union all
      select created_by,unit_id,created_at,'Diárias','Regra de diária cadastrada' from public.professional_pay_rules
      union all
      -- Only the explicit archive transition is unique to this audit source.
      select actor_user_id,unit_id,occurred_at,'Diárias',
        case when new_data->>'archived_at' is null then 'Profissional reativado' else 'Profissional arquivado' end
      from public.audit_logs where table_name='professional_pay_profiles' and action='UPDATE'
        and (new_data->>'archived_at' is null) <> (old_data->>'archived_at' is null)
      union all
      -- The registration dialog also creates an import run. Count the original
      -- command once, including an update to an already existing patient.
      select created_by,unit_id,completed_at,'Cadastros',
        case when file_name='cadastro manual' then
          case when duplicate_rows>0 then 'Cadastro do paciente atualizado' else 'Paciente cadastrado' end
        else 'Importação de cadastros concluída' end
      from public.import_runs where status in ('completed','partial') and imported_rows>0 and completed_at is not null
      union all
      select u.created_by,u.unit_id,u.created_at,'Cadastros','Paciente cadastrado'
      from public.patient_units u where u.source='manual' and not exists (
        select from public.import_runs r where r.unit_id=u.unit_id and r.created_by=u.created_by
          and r.created_at=u.created_at and r.status in ('completed','partial') and r.imported_rows>0)
      union all
      select requested_by,unit_id,requested_at,'Baixas','Baixa solicitada' from public.clinicorp_settlement_requests
      union all
      select c.actor,c.unit_id,c.happened,'Tarefas',
        case t.kind when 'collection_call' then 'Tarefa de cobrança concluída'
          when 'payment_promise' then 'Tarefa de promessa concluída'
          when 'payment_reminder' then 'Tarefa de lembrete concluída'
          when 'invoice' then 'Tarefa fiscal concluída'
          when 'reconciliation' then 'Tarefa de conciliação concluída'
          else 'Tarefa concluída' end
      from lyvra_metrics.completed_tasks c left join public.financial_tasks t on t.id=c.task_id and t.unit_id=c.unit_id
      union all
      -- Reopening and rechecking the same task cannot multiply the total.
      select actor_id,unit_id,recorded_at,'Rotinas financeiras',
        case key when 'payables' then 'Contas a pagar conferidas'
          when 'receivables' then 'Contas a receber conferidas'
          when 'collections' then 'Régua de cobrança executada'
          when 'history' then 'Histórico de atendimentos atualizado'
          when 'weekly_review' then 'Inadimplentes revisados'
          when 'week_ahead' then 'Vencimentos da semana conferidos'
          when 'weekly_results' then 'Resultados da semana apresentados'
          when 'opening' then 'Saldo inicial conferido'
          when 'monthly_outlook' then 'Vencimentos do mês conferidos'
          when 'report' then 'Fechamento apresentado à direção'
          when 'closing' then 'Conferência mensal concluída'
          else 'Rotina financeira concluída' end
      from private.finance_routine_events where version=1
      union all
      select actor_id,unit_id,recorded_at,'Cobrança','Análise de boleto registrada' from private.collection_reviews
      union all
      select actor_id,unit_id,recorded_at,'Fechamento mensal',
        case action when 'close' then 'Mês fechado' when 'reopen' then 'Mês reaberto' end
      from private.monthly_closing_events
      union all
      select actor,unit_id,recorded_at,'Fechamento mensal',
        case when revision=1 then 'Base do mês registrada' else 'Base do mês ajustada' end
      from private.month_basis
      union all
      select actor,unit_id,recorded_at,'Contas a pagar','Posição de contas a pagar importada' from private.ap_positions
      union all
      select actor,unit_id,recorded_at,'Contas a pagar',
        case when ref is null then 'Conferência de compra reaberta' else 'Compra do STERYA conferida' end
      from private.ap_checks
    ), events as (
      select * from contacts
      union all select w.*,null,null from work w
    ), daily as (
      select (e.stamp at time zone 'America/Sao_Paulo')::date as day,e.actor as subject,
        case u.code when 'salto_de_pirapora' then 'salto' else u.code end as unit,
        e.action,e.area,e.outcome,e.channel,count(*) as count,max(e.stamp) as "lastAt"
      from events e
      join public.units u on u.id=e.unit_id and u.is_active
      join public.profile_units pu on pu.user_id=e.actor and pu.unit_id=e.unit_id
      join public.profiles p on p.user_id=e.actor and p.is_active
      where e.action is not null and e.stamp >= starts and e.stamp < ends
        and e.actor=any(p_subjects) and p.role in ('membro','gestora','ceo')
        and p.operational_area is distinct from 'support'
        and (case u.code when 'salto_de_pirapora' then 'salto' else u.code end)=any(p_units)
      group by 1,2,3,4,5,6,7
    )
    select coalesce(jsonb_agg(jsonb_strip_nulls(to_jsonb(d)) order by d.day,d.subject,d.unit,d.action,d.area,d.outcome,d.channel),'[]'::jsonb) from daily d
  );
end;
$$;
