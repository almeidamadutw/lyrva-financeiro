-- The last calendar date is insufficient if the previous request began
-- before midnight in São Paulo. Use the same rule for the queue and the report.
set local lock_timeout = '3s';
create or replace function private.month_book_cutoff(p_period date, ts timestamptz)
returns timestamptz language sql immutable security invoker set search_path='' as $$
  select least((ts at time zone 'America/Sao_Paulo')::date,
    (p_period+interval '1 month')::date)::timestamp at time zone 'America/Sao_Paulo'
$$;
create or replace function private.month_book_due(p_period date, checked timestamptz,
  failure text, review boolean, ts timestamptz)
returns boolean language sql immutable security invoker set search_path='' as $$
  select failure is not null or checked is null or checked < private.month_book_cutoff(p_period,ts)
    or checked <= ts - case
      when p_period=date_trunc('month',ts at time zone 'America/Sao_Paulo')::date then interval '1 hour'
      when p_period=(date_trunc('month',ts at time zone 'America/Sao_Paulo')-interval '1 month')::date then interval '6 hours'
      when review then interval '1 day'
      else interval '7 days' end
$$;
revoke all on function private.month_book_cutoff(date,timestamptz),
  private.month_book_due(date,timestamptz,text,boolean,timestamptz) from public,anon,authenticated,service_role;

create or replace function private.claim_month_book(p_unit_code text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  src private.checkout_sources%rowtype;
  ts timestamptz := clock_timestamp();
  today date := (ts at time zone 'America/Sao_Paulo')::date;
  curr date := date_trunc('month',today::timestamp)::date;
  first_day date;
  last_day date;
  token uuid := gen_random_uuid();
begin
  -- Serializa a escolha da janela sem alterar a fila de checkouts da unidade.
  select s.* into src from private.checkout_sources s join public.units u on u.id = s.unit_id
    where u.code = p_unit_code and u.is_active and s.enabled
      and exists (select from private.clinicorp_sync_control where singleton and enabled)
      and not exists (select from private.clinicorp_sync_unit_limits l
        where l.unit_id = s.unit_id and (l.reminder_source_reserved_until > ts
          or (l.next_source_at > ts and l.consecutive_failures > 0)))
    for update of s skip locked;
  if not found then return null; end if;
  update private.clinicorp_month_books set request_id = null, request_end = null, lease_until = null
    where unit_id = src.unit_id and lease_until <= ts;
  if exists (select from private.clinicorp_month_books b where b.unit_id = src.unit_id
    and (b.request_id is not null or b.pause_until > ts)) then return null; end if;

  select m.d::date into first_day
  from generate_series(curr::timestamp, timestamp '2026-01-01', interval '-1 month') m(d)
  left join private.clinicorp_month_books b on b.unit_id = src.unit_id and b.period = m.d::date
  where (b.retry_at is null or b.retry_at <= ts)
    and private.month_book_due(m.d::date,b.checked_at,b.last_error,b.payload ? 'incomeReview',ts)
  order by (m.d::date = curr) desc, (m.d = curr - interval '1 month') desc,
    b.checked_at nulls first, m.d desc limit 1;
  if first_day is null then return null; end if;
  last_day := least(today, (first_day + interval '1 month')::date - 1);
  insert into private.clinicorp_month_books(unit_id, period, request_id, request_end, lease_until)
    values (src.unit_id, first_day, token, last_day, ts + interval '120 seconds')
    on conflict (unit_id, period) do update set request_id = excluded.request_id,
      request_end = excluded.request_end, lease_until = excluded.lease_until;
  return jsonb_build_object('unit', src.unit_id, 'business', src.business, 'token', token,
    'start', first_day, 'end', last_day);
end;
$$;

create or replace function private.finish_month_book(
  p_token uuid, p_start date, p_payload jsonb, p_error text, p_retry integer
) returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare
  job private.clinicorp_month_books%rowtype;
  failure text := lower(btrim(p_error));
  next_attempt timestamptz;
  limited boolean;
begin
  select b.* into job from private.clinicorp_month_books b
    join private.checkout_sources s on s.unit_id = b.unit_id and s.enabled
    join public.units u on u.id = b.unit_id and u.is_active
    where b.request_id = p_token and b.period = p_start and b.lease_until > clock_timestamp()
    for update of b;
  if not found then
    raise exception 'Janela financeira inválida ou vencida.' using errcode = '22023';
  end if;
  if failure is null then
    if private.valid_month_book(p_payload, job.period, job.request_end) is not true then
      failure := 'invalid_payload';
    end if;
  elsif failure !~ '^[a-z0-9_]{1,48}$' then
    failure := 'source';
  end if;
  if failure is not null then
    limited := failure in ('http_429','429','rate_limit');
    next_attempt := clock_timestamp() + make_interval(secs => case
      when limited and p_retry > 0 then least(p_retry,604800) else 1800 end);
    update private.clinicorp_month_books set request_id = null, request_end = null, lease_until = null,
      last_error = failure, retry_at = next_attempt, pause_until = case when limited then next_attempt end
      where unit_id = job.unit_id and period = job.period;
    return false;
  end if;
  update private.clinicorp_month_books set request_id = null, request_end = null, lease_until = null,
    payload = p_payload, through_day = job.request_end, -- Use the start of the 120-second lease. A request that crosses
    -- midnight cannot certify the entire final day of the previous month.
    checked_at = job.lease_until - interval '120 seconds',
    last_error = null, retry_at = null, pause_until = null
    where unit_id = job.unit_id and period = job.period;
  return true;
end;
$$;

create or replace function private.dispatch_month_books()
returns bigint language plpgsql security invoker set search_path='' as $$
declare curr date:=date_trunc('month',now() at time zone 'America/Sao_Paulo')::date;
begin
  if not exists (select from private.clinicorp_sync_control where singleton and enabled)
    or not exists (select from private.checkout_sources s join public.units u on u.id=s.unit_id
      cross join generate_series(curr::timestamp,timestamp '2026-01-01',interval '-1 month') m(d)
      left join private.clinicorp_month_books b on b.unit_id=s.unit_id and b.period=m.d::date
      where s.enabled and u.is_active and u.code in ('sorocaba','salto_de_pirapora')
        and not exists (select from private.clinicorp_month_books used where used.unit_id=s.unit_id
          and (used.lease_until>now() or used.pause_until>now()))
        and not exists(select from private.clinicorp_sync_unit_limits l where l.unit_id=s.unit_id
          and (l.reminder_source_reserved_until>now() or (l.consecutive_failures>0 and l.next_source_at>now())))
        and (b.retry_at is null or b.retry_at<=now())
        and private.month_book_due(m.d::date,b.checked_at,b.last_error,b.payload ? 'incomeReview',now())) then return null; end if;
  return net.http_post(
    url:='https://mzungwfjrhauyirmjvxi.supabase.co/functions/v1/clinicorp-monthly-finance',
    headers:=jsonb_build_object('Content-Type','application/json','x-lyvra-cron-key',
      (select secret from public.system_secrets where key='clinicorp_auto_sync_key')),
    body:='{}'::jsonb,timeout_milliseconds:=60000);
end;
$$;
revoke all on function private.dispatch_month_books() from public,anon,authenticated,service_role;

create or replace function private.mc_finance(p_unit bigint,p_period date,p_manager boolean)
returns jsonb language sql stable security invoker set search_path='' as $$
  with windows as materialized (
    select b.period,b.through_day,b.checked_at,b.payload,b.last_error
    from private.clinicorp_month_books b where b.unit_id=p_unit
      and b.period>=date '2026-01-01' and b.period<=(now() at time zone 'America/Sao_Paulo')::date
  ), active as (
    select * from windows where period=p_period
  ), costs as (
    select coalesce(sum((line->>'cents')::bigint) filter(where line->>'competence'=to_char(p_period,'YYYY-MM-DD')),0) expenses,
      coalesce(sum((line->>'cents')::bigint) filter(where w.period=p_period and line->>'competence' is null),0) undated
    from windows w cross join lateral jsonb_array_elements(w.payload->'expenses') line
  ), settings as (
    select * from private.month_basis where unit_id=p_unit and period=p_period order by revision desc limit 1
  )
  select jsonb_build_object('source',a.payload,'checkedAt',a.checked_at,'throughDay',a.through_day,
    'cutoffPending',coalesce(a.checked_at < private.month_book_cutoff(p_period,now()),false),
    'failed',a.last_error is not null or coalesce(a.checked_at < private.month_book_cutoff(p_period,now()),false) or coalesce(a.payload ? 'incomeReview', false),
    'basis',case when p_manager then jsonb_build_object(
      'periods',(select count(*) from windows w where w.payload is not null and w.checked_at is not null
        and w.last_error is null and w.checked_at>=private.month_book_cutoff(w.period,now())
        and w.through_day>=least((w.period+interval '1 month')::date-1,(now() at time zone 'America/Sao_Paulo')::date)),
      'expected',((extract(year from now() at time zone 'America/Sao_Paulo')::int-2026)*12+
        extract(month from now() at time zone 'America/Sao_Paulo')::int),
      'expenseCents',c.expenses,'undatedCents',c.undated,'revision',coalesce(s.revision,0),
      'openingCents',s.opening_cents,'revenueCents',s.revenue_cents,'extraCostsCents',coalesce(s.extra_cents,0),
      'excludedCents',coalesce(s.excluded_cents,0),'note',s.note) end)
  from costs c left join active a on true left join settings s on true
$$;
revoke all on function private.mc_finance(bigint,date,boolean) from public,anon,authenticated,service_role;
