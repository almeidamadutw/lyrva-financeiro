-- Separate, read-only fiscal pilot. There are no writes to the financial ledger or invoice queue.
set local lock_timeout = '3s';
create table if not exists private.nfse_sorocaba (
  singleton boolean primary key default true check(singleton),
  unit_id bigint not null references public.units(id),
  issuer text not null check (issuer ~ '^[0-9]{14}$'),
  match_key bytea not null default extensions.gen_random_bytes(32),
  secret_id uuid, expires_at timestamptz,
  nsu bigint not null default 0 check(nsu between 0 and 9007199254740991),
  latest text not null default 'disconnected' check(latest in ('disconnected','running','success','more',
    'certificate','denied','rate_limit','unavailable','invalid_response')),
  last_success timestamptz, next_try timestamptz, lease_until timestamptz,
  token_hash bytea, ticket_hash bytea, session_id uuid,
  check ((secret_id is null)=(expires_at is null)),
  check (num_nonnulls(token_hash,ticket_hash)=case when lease_until is null then 0 else 1 end)
);
create table if not exists private.nfse_sorocaba_notes (
  access_key text primary key, number text not null, issued_on date not null, competence date not null,
  cents bigint not null check(cents between 0 and 9007199254740991), recipient_hash bytea
);
create index if not exists nfse_sorocaba_emission on private.nfse_sorocaba_notes(issued_on desc,access_key);
create table if not exists private.nfse_sorocaba_events (
  access_key text primary key, status text not null check(status in ('cancelled','replaced'))
);
create table if not exists private.nfse_sorocaba_audit (
  happened_at timestamptz default now() not null, actor uuid not null, action text not null check(action in ('connect','disconnect'))
);
alter table private.nfse_sorocaba enable row level security;
alter table private.nfse_sorocaba_notes enable row level security;
alter table private.nfse_sorocaba_events enable row level security;
alter table private.nfse_sorocaba_audit enable row level security;
revoke all on private.nfse_sorocaba, private.nfse_sorocaba_notes, private.nfse_sorocaba_events,
  private.nfse_sorocaba_audit from public, anon, authenticated, service_role;

-- Pin once from the issuer field of the 50-character access keys of previously
-- authorized Sorocaba invoices. Fail closed if more than one issuer exists.
insert into private.nfse_sorocaba(unit_id,issuer)
select u.id,min(substr(k[1],10,14)) from public.units u
join private.clinicorp_inbox src on src.unit_id=u.id and src.entity_type='invoice'
cross join lateral regexp_matches(src.payload->>'url','(?:^|[^0-9])(3552205[12]2[0-9]{41})(?:[^0-9]|$)') k
where u.code='sorocaba' and u.is_active and lower(src.payload->>'Type')='nfse'
  and lower(src.payload->>'Status') in ('autorized','authorized','autorizada','autorizado')
group by u.id having count(distinct k[1])>=3 and count(distinct substr(k[1],10,14))=1
on conflict do nothing;

create or replace function private.nfse_sorocaba_report(p_month date,p_offset int)
returns jsonb language sql stable security invoker set search_path='' as $$
  with state as materialized (select * from private.nfse_sorocaba),
  notes as materialized (
    select n.*,coalesce(e.status,'active') as status from private.nfse_sorocaba_notes n
    left join private.nfse_sorocaba_events e using(access_key)
    where n.issued_on>=p_month and n.issued_on<p_month+interval '1 month'
  ), dates as (
    select issued_on as day from notes union select competence from notes
  ), payments as materialized (
    select a.clinicorp_payment_id as id, d.day,round(100*a.amount)::bigint as cents,
      extensions.hmac(convert_to(doc.number,'UTF8'),s.match_key,'sha256') as recipient_hash
    from state s cross join dates d
    join public.clinicorp_payment_snapshot a on
      coalesce(private.fiscal_clinicorp_day(a.raw->>'ConfirmedDate'),private.fiscal_clinicorp_day(a.raw->>'ReceivedDate'))=d.day
    cross join lateral (select regexp_replace(coalesce(nullif(trim(a.raw->>'PayerDocumentNumber'),''),a.raw->>'PayerCPF'),'[^0-9]','','g') as number) doc
    where a.unit_id=s.unit_id and a.source_presence='present' and a.payment_confirmed and not a.cancelled
      and a.payment_form ilike '%boleto%' and a.amount>0 and coalesce(a.raw->>'CancelInstallment','')<>'X'
      and doc.number ~ '^([0-9]{11}|[0-9]{14})$' and doc.number<>repeat(left(doc.number,1),length(doc.number))
  ), possible as (
    -- Look across month boundaries too. Two invoices for one receipt are ambiguous.
    select n.access_key,p.day,count(*) over(partition by n.access_key) as payments,
      count(*) over(partition by p.id) as notes
    from private.nfse_sorocaba_notes n join payments p on n.recipient_hash=p.recipient_hash
      and n.cents=p.cents and p.day in (n.competence,n.issued_on)
    where not exists(select 1 from private.nfse_sorocaba_events e where e.access_key=n.access_key)
  ), matches as (
    select access_key,bool_and(payments=1 and notes=1) as unique_pair,min(day) as day from possible group by access_key
  ), result as materialized (
    select n.*,case when n.status<>'active' or n.recipient_hash is null then 'none'
      when m.unique_pair then 'candidate' when m.access_key is null then 'unmatched' else 'ambiguous' end as match,
      case when m.unique_pair then m.day end as paid_on
    from notes n left join matches m using(access_key)
  ), page as (select * from result order by issued_on desc,access_key limit 50 offset p_offset)
  select jsonb_build_object('unit','sorocaba','month',to_char(p_month,'YYYY-MM'),'offset',p_offset,
    'connected',s.secret_id is not null,'issuerSuffix',right(s.issuer,4),'expiresAt',s.expires_at,
    'lastSuccess',s.last_success,'nextTry',s.next_try,
    'latest',case when s.latest='running' and s.lease_until<=now() then 'unavailable' else s.latest end,
    'total',(select count(*) from result),'activeCount',(select count(*) from result where status='active'),
    'activeCents',(select coalesce(sum(cents),0) from result where status='active'),
    'matchedCount',(select count(*) from result where match='candidate'),
    'items',coalesce((select jsonb_agg(jsonb_build_object('number',p.number,'issuedOn',p.issued_on,
      'competence',p.competence,'cents',p.cents,'status',p.status,'match',p.match,'paidOn',p.paid_on)
      order by p.issued_on desc,p.access_key) from page p),'[]'::jsonb))
  from state s
$$;
revoke all on function private.nfse_sorocaba_report(date,int) from public,anon,authenticated,service_role;

-- The dispatcher never puts the certificate, password or service keys in the job queue.
create or replace function private.dispatch_nfse_sorocaba()
returns bigint language plpgsql security definer set search_path='' as $$
declare s private.nfse_sorocaba; job bigint; token text;
begin
  select * into s from private.nfse_sorocaba where singleton for update skip locked;
  if not found or s.secret_id is null or s.lease_until>now() then return null; end if;
  if s.lease_until is not null then
    update private.nfse_sorocaba set latest='unavailable',ticket_hash=null,token_hash=null,lease_until=null,
      next_try=now()+interval '65 minutes' where singleton;
    return null;
  end if;
  if s.expires_at<=now() then
    update private.nfse_sorocaba set latest='certificate',next_try=null where singleton and latest<>'certificate';
    return null;
  end if;
  if s.next_try is null or s.next_try>now() or not exists(
    select 1 from public.units where id=s.unit_id and code='sorocaba' and is_active) then return null; end if;
  token:=encode(extensions.gen_random_bytes(32),'hex');
  job:=net.http_post(url:='https://lyvrafinanceiro.com.br/api/nfse/sorocaba',
    headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||token),
    body:='{}'::jsonb,timeout_milliseconds:=80000);
  if job is null then return null; end if;
  update private.nfse_sorocaba set latest='running',lease_until=now()+interval '2 minutes',next_try=null,
    token_hash=sha256(convert_to(token,'UTF8')),session_id=null where singleton;
  return job;
end;
$$;
revoke all on function private.dispatch_nfse_sorocaba() from public,anon,authenticated,service_role;

-- Only a production workload authenticated by the Edge bridge may call this RPC.
-- Support is verified against the Hub on the server, then the live native session is checked here.
create or replace function public.nfse_sorocaba_beta(p_action text,p_input jsonb)
returns jsonb language plpgsql security definer set search_path='' set timezone='UTC' as $$
declare
  s private.nfse_sorocaba; ts timestamptz:=clock_timestamp();
  month_start date:=date_trunc('month',ts at time zone 'America/Sao_Paulo')::date;
  page_offset int:=0; session_key uuid; actor_id uuid; ticket text; sealed text;
  b jsonb; r jsonb; new_nsu bigint; scanned int; failure text; recipient bytea;
begin
  if jsonb_typeof(p_input) is distinct from 'object' or p_action is null or
     p_action not in ('read','disconnect','reserve','claim','finish') then
    raise invalid_parameter_value using message='Invalid operation';
  end if;
  if p_action='read' then
    select * into strict s from private.nfse_sorocaba where singleton;
  else
    select * into strict s from private.nfse_sorocaba where singleton for update;
  end if;
  ts:=clock_timestamp();
  if not exists(select 1 from public.units where id=s.unit_id and code='sorocaba' and is_active) then
    raise insufficient_privilege using message='Unit unavailable';
  end if;
  if p_action in ('read','disconnect','reserve') or (p_action='finish' and s.session_id is not null) then
    actor_id:=(p_input->>'subject')::uuid;
    session_key:=(p_input->>'session')::uuid;
    if not exists (
      select 1 from private.lyvra_hub_sessions h join auth.sessions a on a.id=h.session_id and a.user_id=h.subject
      join public.profiles p on p.user_id=h.subject
      where h.subject=actor_id and h.session_id=session_key and h.token_hash=p_input->>'token'
        and h.revoked_at is null and h.expires_at>ts and h.lease_until>ts and (a.not_after is null or a.not_after>ts)
        and p.is_active and p.role=h.role and p.operational_area=h.area
        and cardinality(h.units)>0 and private.lyvra_hub_profile_units(h.subject)=h.units
    ) then raise insufficient_privilege using message='Access denied'; end if;
  end if;
  if p_action='read' then
    if p_input ? 'month' then
      if coalesce(p_input->>'month','') !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' then
        raise invalid_parameter_value using message='Invalid month';
      end if;
      month_start:=((p_input->>'month')||'-01')::date;
    end if;
    page_offset:=coalesce((p_input->>'offset')::int,0);
    if page_offset<0 or page_offset%50<>0 then raise invalid_parameter_value using message='Invalid offset'; end if;
    return private.nfse_sorocaba_report(month_start,page_offset);
  elsif p_action='disconnect' then
    delete from vault.secrets where id=s.secret_id;
    update private.nfse_sorocaba set secret_id=null,expires_at=null,latest='disconnected',
      next_try=case when latest in ('rate_limit','disconnected','success') and next_try>ts then next_try end,
      ticket_hash=null,token_hash=null,lease_until=null,session_id=null where singleton;
    insert into private.nfse_sorocaba_audit(actor,action) values(actor_id,'disconnect');
    return jsonb_build_object('ok',true);
  elsif p_action in ('reserve','claim') then
    if p_action='reserve' then
      if s.secret_id is not null or s.lease_until>ts then return jsonb_build_object('error','busy'); end if;
      if s.next_try>ts then return jsonb_build_object('error','rate_limit'); end if;
    else
      if s.secret_id is null or s.token_hash is null or s.lease_until is null or s.lease_until<=ts or
         s.token_hash is distinct from sha256(convert_to(p_input->>'token','UTF8')) then
        raise insufficient_privilege using message='Invalid job';
      end if;
      select decrypted_secret into strict sealed from vault.decrypted_secrets where id=s.secret_id;
    end if;
    ticket:=encode(extensions.gen_random_bytes(32),'hex');
    update private.nfse_sorocaba set ticket_hash=sha256(convert_to(ticket,'UTF8')),token_hash=null,
      session_id=session_key,lease_until=ts+interval '2 minutes',latest='running',next_try=null where singleton;
    return jsonb_strip_nulls(jsonb_build_object('ticket',ticket,'cnpj',s.issuer,'nsu',s.nsu,'sealed',sealed));
  end if;
  if s.ticket_hash is null or s.lease_until is null or s.lease_until<=ts or s.session_id is distinct from session_key
     or s.ticket_hash is distinct from sha256(convert_to(p_input->>'ticket','UTF8')) then
    raise insufficient_privilege using message='Invalid ticket';
  end if;
  failure:=p_input->>'error';
  if failure is not null then
    if failure not in ('denied','certificate','rate_limit','invalid_response','unavailable') then
      raise invalid_parameter_value using message='Invalid status';
    end if;
    update private.nfse_sorocaba set latest=failure,lease_until=null,ticket_hash=null,session_id=null,
      next_try=case when failure='rate_limit' then ts+interval '65 minutes'
        when secret_id is not null and failure in ('unavailable','invalid_response') then ts+interval '65 minutes' end
    where singleton;
    return jsonb_build_object('ok',true);
  end if;

  b:=p_input->'batch';
  new_nsu:=(b->>'lastNsu')::bigint;
  scanned:=(b->>'scanned')::int;
  if new_nsu is null or scanned is null or scanned not between 0 and 50 or new_nsu<>s.nsu+scanned
    or jsonb_typeof(b->'invoices') is distinct from 'array' or jsonb_typeof(b->'events') is distinct from 'array'
    or jsonb_array_length(b->'invoices')>scanned or jsonb_array_length(b->'events')>scanned then
    raise invalid_parameter_value using message='Invalid batch';
  end if;
  for r in select value from jsonb_array_elements((b->'invoices')||(b->'events')) loop
    if coalesce(r->>'key','') !~ '^3552205[12]2[0-9]{36}[0-9A-Z]{4}[0-9]$'
      or substr(r->>'key',10,14)<>s.issuer then
      raise invalid_parameter_value using message='Wrong invoice issuer';
    end if;
  end loop;
  for r in select value from jsonb_array_elements(b->'invoices') loop
    if coalesce(r->>'number','') !~ '^[1-9][0-9]{0,12}$' or lpad(r->>'number',13,'0')<>substr(r->>'key',24,13)
      or coalesce(r->>'cents','') !~ '^[0-9]{1,16}$' or (r->>'recipient' is not null and
        r->>'recipient' !~ '^([0-9]{11}|[A-Z0-9]{14})$') then
      raise invalid_parameter_value using message='Invalid invoice';
    end if;
    recipient:=extensions.hmac(convert_to(r->>'recipient','UTF8'),s.match_key,'sha256');
    insert into private.nfse_sorocaba_notes as n(access_key,number,issued_on,competence,cents,recipient_hash)
    values(r->>'key',r->>'number',(r->>'issuedOn')::date,(r->>'competence')::date,(r->>'cents')::bigint,recipient)
    on conflict(access_key) do nothing;
    if not found and not exists(select 1 from private.nfse_sorocaba_notes n where n.access_key=r->>'key'
      and n.number=r->>'number' and n.issued_on=(r->>'issuedOn')::date and n.competence=(r->>'competence')::date
      and n.cents=(r->>'cents')::bigint and n.recipient_hash is not distinct from recipient) then
      raise invalid_parameter_value using message='Conflicting invoice';
    end if;
  end loop;
  for r in select value from jsonb_array_elements(b->'events') loop
    insert into private.nfse_sorocaba_events as e(access_key,status) values(r->>'key',r->>'status')
      on conflict(access_key) do update set status='replaced' where excluded.status='replaced' and e.status='cancelled';
  end loop;
  if s.session_id is not null then
    if s.secret_id is not null or coalesce(p_input->>'sealed','') !~ '^[A-Za-z0-9_-]+$'
      or length(p_input->>'sealed') not between 100 and 500000
      or p_input->>'expiresAt' is null or (p_input->>'expiresAt')::timestamptz<=ts then
      raise invalid_parameter_value using message='Invalid configuration';
    end if;
    s.secret_id:=vault.create_secret(p_input->>'sealed');
    s.expires_at:=(p_input->>'expiresAt')::timestamptz;
    insert into private.nfse_sorocaba_audit(actor,action) values(actor_id,'connect');
  end if;
  -- One atomic page. A rolled-back insert, lease loss or provider error cannot move the cursor.
  update private.nfse_sorocaba set nsu=new_nsu,latest=case when scanned=50 then 'more' else 'success' end,
    last_success=ts,next_try=ts+case when scanned=50 then interval '2 minutes' else interval '65 minutes' end,
    ticket_hash=null,session_id=null,lease_until=null,secret_id=s.secret_id,expires_at=s.expires_at where singleton;
  return jsonb_build_object('ok',true);
end;
$$;
revoke all on function public.nfse_sorocaba_beta(text,jsonb) from public,anon,authenticated;
grant execute on function public.nfse_sorocaba_beta(text,jsonb) to service_role;
select cron.schedule('lyvra_nfse_sorocaba_beta','*/2 * * * *','select private.dispatch_nfse_sorocaba()');
