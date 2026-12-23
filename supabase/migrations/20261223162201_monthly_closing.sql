set local lock_timeout = '3s';

-- Each revision is a new event. No update, delete or operational posting.
create table if not exists private.monthly_closing_events (
  unit_id bigint not null references public.units(id),
  period date not null check (extract(day from period)=1),
  revision integer not null check (revision>0),
  action text not null check (action in ('close','reopen')),
  actor_id uuid not null, actor_name text not null, recorded_at timestamptz not null default clock_timestamp(),
  note text check (char_length(note)<=400), report jsonb,
  primary key(unit_id,period,revision),
  check ((action='close' and jsonb_typeof(report)='object' and report is not null)
      or (action='reopen' and report is null and note is not null and length(btrim(note))>0))
);
alter table private.monthly_closing_events enable row level security;
revoke all on private.monthly_closing_events from public,anon,authenticated,service_role;

-- The debt still open at observation time, grouped by its due month. This
-- intentionally does not reconstruct a balance as of the last calendar day.
create or replace function private.mc_collections(p_unit bigint,p_start date,p_end date)
returns jsonb language sql stable security invoker set search_path='' as $$
  with portfolio as (
    select i.expected_amount-i.paid_amount as amount,
      (s.source_presence='present' and s.source_presence_checked_at >=
        (select seeded_at from private.clinicorp_sync_control where singleton)
        and s.amount=i.expected_amount and i.paid_amount=0 and s.due_date=i.due_date
        and s.clinicorp_patient_id=pu.clinicorp_patient_id
        and not s.payment_received and not s.payment_confirmed and not s.cancelled) is true as verified
    from public.collection_cases cc
    join public.patient_units pu on pu.id=cc.patient_unit_id and pu.unit_id=cc.unit_id
      and pu.is_active and pu.settled_at is null and pu.clinicorp_patient_id is not null
    join public.installments i on i.id=cc.installment_id and i.unit_id=cc.unit_id
      and i.source='clinicorp' and i.clinicorp_source_state='open'
      and i.status not in ('paid','cancelled','refunded') and i.expected_amount>i.paid_amount
      and i.due_date>=p_start and i.due_date<least(p_end,(now() at time zone 'America/Sao_Paulo')::date)
    join public.payment_plans pp on pp.id=i.payment_plan_id and pp.unit_id=i.unit_id and pp.patient_unit_id=pu.id
      and pp.source='clinicorp' and pp.status='active' and pp.archived_at is null
    left join public.clinicorp_payment_snapshot s on s.unit_id=cc.unit_id and s.clinicorp_payment_id=i.clinicorp_installment_id
    where cc.unit_id=p_unit and cc.status not in ('paid','closed')
      and (pp.payment_method='boleto' or private.clinicorp_verified_open_boleto_installment(i.id))
  )
  select jsonb_build_object(
    'count',count(*) filter(where verified),
    'overdueCents',coalesce(sum(round(amount*100)) filter(where verified),0),
    'unverified',count(*) filter(where not verified))
    || (select jsonb_build_object('agreements',count(*),'agreedCents',coalesce(sum(round(a.offered*100)),0))
      from private.ra_records a where a.unit_id=p_unit and a.phase='closed'
        and a.day>=p_start and a.day<p_end and a.day<=(now() at time zone 'America/Sao_Paulo')::date)
  from portfolio
$$;
revoke all on function private.mc_collections(bigint,date,date) from public,anon,authenticated,service_role;


create or replace function private.mc_receipts(p_unit bigint, p_start date, p_end date)
returns jsonb language sql stable security invoker set search_path = '' as $mc_receipts$
  -- The snapshot is unique per unit/payment. Ledger entries only check for
  -- conflicts. Never add them to the snapshot or interpret a due date as cash.
  with candidates as materialized (
    select s.unit_id, s.clinicorp_payment_id, s.amount, s.payment_received,
           s.payment_confirmed and s.source_presence = 'present' and s.amount > 0
             and upper(btrim(coalesce(r."ExternalStatus", ''))) in ('', 'PAID') as verified
    from public.clinicorp_payment_snapshot s
    cross join lateral jsonb_to_record(s.raw) as r("Canceled" text, "CancelInstallment" text, "ExternalStatus" text)
    where s.unit_id = p_unit and not s.cancelled and (s.payment_received or s.payment_confirmed)
      and coalesce(case when s.payment_received then private.clinicorp_posting_day(s.raw->>'ReceivedDate') end,
                   private.clinicorp_posting_day(s.raw->>'ConfirmedDate'))
          between p_start and least(p_end - 1, (now() at time zone 'America/Sao_Paulo')::date)
      and btrim(coalesce(r."Canceled", '')) = '' and btrim(coalesce(r."CancelInstallment", '')) = ''
      and upper(btrim(coalesce(r."ExternalStatus", ''))) not in ('CANCELED', 'CANCELLED')
  ), reviewed as materialized (
    -- Both joins use unique (unit_id, clinicorp_*_id) keys.
    select c.payment_received, round(c.amount * 100)::bigint as cents,
           c.verified
             and (p.id is null or (p.amount = c.amount and p.reversed_at is null
                                   and p.status not in ('reversed', 'refunded', 'chargeback')))
             and (i.id is null or (i.expected_amount = c.amount and (i.paid_amount = 0 or i.paid_amount = c.amount)
                                   and i.status not in ('refunded', 'chargeback')
                                   and not exists (
                                     select 1 from public.payments x
                                     where x.unit_id = c.unit_id and x.installment_id = i.id and x.source = 'clinicorp'
                                       and (x.reversed_at is not null or x.status in ('reversed', 'refunded', 'chargeback'))
                                   ))) as valid
    from candidates c
    left join public.payments p on p.unit_id = c.unit_id and p.clinicorp_payment_id = c.clinicorp_payment_id
      and p.source = 'clinicorp'
    left join public.installments i on i.unit_id = c.unit_id and i.clinicorp_installment_id = c.clinicorp_payment_id
      and i.source = 'clinicorp'
    where i.status is distinct from 'cancelled'
  ), coverage as (
    -- Source posting days, not a guarantee that all past receipts were reconciled.
    select count(*) as days, max(d.last_success_at) as synced_at
    from private.clinicorp_sync_days d
    where d.unit_id = p_unit and d.status = 'done' and d.last_success_at is not null
      and d.posting_day between p_start and least(p_end - 1, (now() at time zone 'America/Sao_Paulo')::date)
  )
  select jsonb_build_object(
    'receivedCents', coalesce(sum(cents) filter (where payment_received and valid), 0),
    'count', count(*) filter (where payment_received and valid),
    'uncertainCount', count(*) filter (where payment_received and valid is not true),
    'confirmedOnlyCents', coalesce(sum(cents) filter (where not payment_received and valid), 0),
    'confirmedOnlyCount', count(*) filter (where not payment_received and valid),
    'coveredDays', (select days from coverage),
    'lastSyncAt', (select synced_at from coverage)
  ) from reviewed;
$mc_receipts$;
revoke execute on function private.mc_receipts(bigint, date, date) from public, anon, authenticated, service_role;
-- p_start é o primeiro dia da competência e p_end é o primeiro dia seguinte ao mês.
-- Somente o agregador interno chama esta função. Cada módulo mantém sua autorização.
create or replace function private.mc_operations(p_unit bigint, p_start date, p_end date)
returns jsonb
language sql stable security invoker
set search_path = ''
as $mc_operations$
  select jsonb_build_object(
    'invoices', case when private.can_read_invoice_delivery(p_unit)
      and exists (select from public.units u where u.id = p_unit and u.is_active
        and u.code in ('sorocaba', 'salto_de_pirapora')) then (
      -- Mesmas chaves e prioridade de datas de private.fiscal_paid_boleto_queue.
      -- Agregar antes da paginação evita reler toda a fila para cada situação.
      with receipts as materialized (
        select s.clinicorp_patient_id as patient_ref, s.clinicorp_payment_id as payment_ref,
          s.raw->>'InvoiceId' as advertised, null::bigint as legacy_id
        from public.clinicorp_payment_snapshot s
        cross join lateral (select coalesce(private.fiscal_clinicorp_day(s.raw->>'ConfirmedDate'),
          private.fiscal_clinicorp_day(s.raw->>'ReceivedDate')) as day) d
        where s.unit_id = p_unit and s.source_presence = 'present'
          and s.payment_confirmed and not s.cancelled and s.payment_form ilike '%boleto%'
          and d.day >= p_start and d.day < p_end
        union all
        -- Um snapshot negativo ou cancelado também impede o uso do pagamento antigo.
        select nullif(btrim(p.raw_data->>'PatientId'), ''), p.clinicorp_payment_id,
          p.raw_data->>'InvoiceId', p.installment_id
        from public.payments p
        cross join lateral (select coalesce(private.fiscal_clinicorp_day(p.raw_data->>'ConfirmedDate'),
          private.fiscal_clinicorp_day(p.raw_data->>'ReceivedDate')) as day) d
        where p.unit_id = p_unit and p.source = 'clinicorp' and p.status = 'confirmed'
          and p.payment_method = 'boleto' and upper(btrim(p.raw_data->>'PaymentConfirmed')) = 'X'
          and p.installment_id is not null and d.day >= p_start and d.day < p_end
          and not exists (select from public.clinicorp_payment_snapshot s
            where s.unit_id = p_unit and s.clinicorp_payment_id = p.clinicorp_payment_id)
      ), titles as materialized (
        select i.id, r.patient_ref, r.payment_ref, r.advertised
        from receipts r
        join public.installments i on i.unit_id = p_unit and i.clinicorp_installment_id = r.payment_ref
          and (r.legacy_id is null or r.legacy_id = i.id)
        join public.payment_plans pp on pp.unit_id = p_unit and pp.id = i.payment_plan_id
          and pp.source = 'clinicorp'
        join public.patient_units pu on pu.unit_id = p_unit and pu.id = pp.patient_unit_id
          and pu.clinicorp_patient_id = r.patient_ref
        where i.source = 'clinicorp' and i.status = 'paid' and i.clinicorp_source_state = 'paid'
          and i.confirmed_at is not null and i.paid_amount > 0
      ), documents as (
        select btrim(src.payload->>'ReferenceId') as payment_ref,
          btrim(src.payload->>'PatientId') as patient_ref, src.external_id,
          src.external_id = nullif(btrim(src.payload->>'InvoiceId'), '')
            and private.normalize_match_text(src.payload->>'Status')
              in ('autorized', 'authorized', 'autorizada', 'autorizado') as authorized
        from private.clinicorp_inbox src
        where src.unit_id = p_unit and src.entity_type = 'invoice'
          and private.normalize_match_text(src.payload->>'Type') = 'nfse'
      ), per_title as materialized (
        select payment_ref, patient_ref, case when count(*) filter (where authorized) = 1
          then max(external_id) filter (where authorized) end as authorized_id
        from documents group by payment_ref, patient_ref
      ), classified as (
        select case when f.authorized_id is not null then 'issued'
          when f.payment_ref is not null or lower(btrim(t.advertised)) not in ('', 'null', 'undefined', '0', '-')
            then 'pending' else 'unissued' end as status,
          d.sent_at
        from titles t
        left join per_title f on f.payment_ref = t.payment_ref and f.patient_ref = t.patient_ref
        left join private.invoice_deliveries d on d.unit_id = p_unit
          and d.installment_id = t.id and d.invoice_id = f.authorized_id
      )
      select jsonb_build_object(
        'total', count(*), 'issued', count(*) filter (where status = 'issued'),
        'sent', count(sent_at), 'pending', count(*) filter (where status = 'pending'),
        'unissued', count(*) filter (where status = 'unissued')
      ) from classified
    ) end,
    'checkouts', case when exists (select from private.checkout_units() u where u.id = p_unit) then (
      -- Diferença a conferir nas duas filas ativas, inclusive títulos a vencer.
      select jsonb_build_object(
        'open', count(*) filter (where e.stage = 'open'),
        'review', count(*) filter (where e.stage = 'review'),
        'gapCents', coalesce(sum(e.amount_cents - e.checkout_cents), 0),
        'checkedAt', (select w.checked_at from private.checkout_windows w
          where w.unit_id = p_unit and w.period = p_start),
        'syncError', coalesce((select s.last_error or not s.enabled
          from private.checkout_sources s where s.unit_id = p_unit), true)
      )
      from private.checkout_estimates e
      where e.unit_id = p_unit and e.approved_on >= p_start and e.approved_on < p_end
        and e.active and e.amount_cents > e.checkout_cents and e.stage in ('open', 'review')
    ) end,
    'terminations', case when exists (select from private.termination_units() u where u.id = p_unit) then (
      -- O saldo é o das parcelas ainda em aberto dos distratos do mês de cancelamento.
      select jsonb_build_object(
        'count', count(*), 'unsigned', count(*) filter (where not t.signed),
        'receiveCents', coalesce(sum(v.balance) filter (where t.direction = 'receive'), 0),
        'refundCents', coalesce(sum(v.balance) filter (where t.direction = 'refund'), 0)
      )
      from private.patient_terminations t
      cross join lateral (
        select sum((part->>'cents')::bigint) as balance
        from jsonb_array_elements(t.parts) part where not (part->>'paid')::boolean
      ) v
      where t.unit_id = p_unit and t.cancelled_on >= p_start and t.cancelled_on < p_end
    ) end,
    'attendance', case when private.can_manage_professional_pay(p_unit) then (
      -- A pagar inclui as diárias conferidas que ainda aguardam aprovação.
      select jsonb_build_object(
        'pending', count(*) filter (where a.status = 'pending'),
        'awaitingApproval', count(*) filter (where a.status = 'validated' and a.approved_at is null),
        'approved', count(*) filter (where a.status = 'validated' and a.approved_at is not null),
        'paid', count(*) filter (where a.status = 'paid'),
        'dueCents', coalesce(sum(a.amount_cents) filter (where a.status = 'validated'), 0),
        'paidCents', coalesce(sum(a.amount_cents) filter (where a.status = 'paid'), 0)
      )
      from public.professional_attendance a
      where a.unit_id = p_unit and a.work_date >= p_start and a.work_date < p_end
        and a.status <> 'cancelled'
    ) end
  );
$mc_operations$;

revoke execute on function private.mc_operations(bigint, date, date) from public, anon, authenticated, service_role;
-- Only the server computes book values. The client preview is used exclusively
-- to reject a confirmation made after the figures or the revision changed.
create or replace function private.monthly_closing(
  p_unit_code text, p_month date, p_action text, p_revision integer, p_preview jsonb, p_note text
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  uid uuid := auth.uid();
  u bigint;
  next_month date;
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  manager boolean := private.can_view_management_data() is true;
  actor text;
  rev integer;
  closed boolean;
  live jsonb;
  events jsonb;
  blocked text[] := '{}';
  reason text := nullif(btrim(regexp_replace(p_note,'[[:space:]]+',' ','g')),'');
begin
  select a.id into u from private.checkout_units() a where a.code=p_unit_code;
  if uid is null or u is null or private.ra_allowed(u) is not true then
    raise exception 'Sem acesso ao fechamento desta unidade.' using errcode='42501';
  end if;
  if p_month is null or not isfinite(p_month) or extract(day from p_month)<>1 or p_month<date '2026-01-01'
     or p_month>today or p_action is null or p_action not in ('read','close','reopen') then
    raise exception 'Confira a competência e a operação.' using errcode='22023';
  end if;
  next_month := (p_month + interval '1 month')::date;
  if p_action<>'read' then
    if not manager then
      raise exception 'Somente a gestão da unidade pode fechar e reabrir.' using errcode='42501';
    end if;
    if char_length(reason)>400 or (p_action='reopen' and reason is null) then
      raise exception 'Confira a justificativa de até 400 caracteres.' using errcode='22023';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('lyvra.monthly:'||u||':'||(p_month-date '2026-01-01'),0));
  end if;
  select coalesce(max(e.revision),0) into rev from private.monthly_closing_events e
    where e.unit_id=u and e.period=p_month;
  closed := rev%2=1;
  if p_action<>'read' and (rev is distinct from p_revision or (p_action='reopen')<>closed) then
    raise exception 'O fechamento mudou. Atualize a prévia.' using errcode='40001';
  end if;

  -- One statement gives all amounts the same database snapshot.
  select private.mc_operations(u,p_month,next_month) || jsonb_build_object(
    'receipts',private.mc_receipts(u,p_month,next_month),
    'collections',private.mc_collections(u,p_month,next_month)) into live;

  if next_month>today then blocked:=array_append(blocked,'month'); end if;
  if (live#>>'{receipts,coveredDays}')::int is distinct from least(today+1,next_month)-p_month then
    blocked:=array_append(blocked,'coverage');
  end if;
  if (live#>>'{receipts,uncertainCount}')::int is distinct from 0 then
    blocked:=array_append(blocked,'receipts');
  end if;
  if live#>>'{checkouts,checkedAt}' is null or
    (next_month<=today and (live#>>'{checkouts,checkedAt}')::timestamptz < (next_month::timestamp at time zone 'America/Sao_Paulo'))
    or (live#>>'{checkouts,syncError}')::boolean is not false then
    blocked:=array_append(blocked,'checkouts');
  end if;
  if exists(select 1 from unnest(array['invoices','attendance','terminations','receipts','collections']) k
    where jsonb_typeof(live->k) is distinct from 'object') then
    blocked:=array_append(blocked,'access');
  end if;
  if p_action='close' then
    if cardinality(blocked)>0 then
      raise exception 'Confira a competência e as pendências das fontes.' using errcode='22023';
    end if;
    if (p_preview #- '{receipts,lastSyncAt}' #- '{checkouts,checkedAt}') is distinct from
       (live #- '{receipts,lastSyncAt}' #- '{checkouts,checkedAt}') then
      raise exception 'Os valores mudaram. Atualize e confira novamente.' using errcode='40001';
    end if;
  end if;
  if p_action<>'read' then
    select coalesce(nullif(btrim(p.full_name),''),'Gestão') into actor from public.profiles p where p.user_id=uid;
    rev:=rev+1;
    insert into private.monthly_closing_events(unit_id,period,revision,action,actor_id,actor_name,note,report)
      values(u,p_month,rev,p_action,uid,actor,reason,case when p_action='close' then live end);
  end if;

  -- Reapply today's permissions even to figures saved by the CEO. Management
  -- notes are restricted to management and never included in a member's export.
  select coalesce(jsonb_agg(jsonb_build_object('action',e.action,'at',e.recorded_at,
    'revision',e.revision,'actor',e.actor_name,'note',case when manager then e.note end,
    'report',case when e.report is not null then e.report || jsonb_build_object(
      'attendance',case when jsonb_typeof(live->'attendance')='object' then e.report->'attendance' end,
      'invoices',case when jsonb_typeof(live->'invoices')='object' then e.report->'invoices' end,
      'terminations',case when jsonb_typeof(live->'terminations')='object' then e.report->'terminations' end)
    end) order by e.revision desc),'[]'::jsonb) into events
  from private.monthly_closing_events e where e.unit_id=u and e.period=p_month and e.revision<=rev;
  return jsonb_build_object('unit',p_unit_code,'month',p_month,'canClose',manager,
    'revision',rev,'live',live,'history',events,'blocked',blocked,'readAt',statement_timestamp());
end;
$$;

create or replace function public.monthly_closing(
  p_unit_code text, p_month date, p_action text default 'read', p_revision integer default 0,
  p_preview jsonb default null, p_note text default null
) returns jsonb language sql volatile security invoker set search_path='' as $$
  select private.monthly_closing(p_unit_code,p_month,p_action,p_revision,p_preview,p_note);
$$;
revoke all on function private.monthly_closing(text,date,text,integer,jsonb,text),
  public.monthly_closing(text,date,text,integer,jsonb,text) from public,anon,authenticated,service_role;
grant execute on function private.monthly_closing(text,date,text,integer,jsonb,text),
  public.monthly_closing(text,date,text,integer,jsonb,text) to authenticated;
notify pgrst,'reload schema';
