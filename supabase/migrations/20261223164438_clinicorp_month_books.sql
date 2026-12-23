-- Um mês por unidade. Uma nova tentativa nunca apaga o último relatório válido.
create table if not exists private.clinicorp_month_books (
  unit_id bigint not null references public.units(id),
  period date not null check (period >= date '2026-01-01' and extract(day from period) = 1),
  payload jsonb check (jsonb_typeof(payload) = 'object'),
  through_day date,
  checked_at timestamptz,
  last_error text check (last_error ~ '^[a-z0-9_]{1,48}$'),
  retry_at timestamptz,
  pause_until timestamptz,
  request_id uuid unique,
  request_end date,
  lease_until timestamptz,
  primary key (unit_id, period),
  check ((payload is null) = (checked_at is null) and (payload is null) = (through_day is null)),
  check ((request_id is null) = (request_end is null) and (request_id is null) = (lease_until is null)),
  check (through_day >= period and through_day < period + interval '1 month'),
  check (request_end >= period and request_end < period + interval '1 month')
);
create unique index if not exists clinicorp_month_books_one_request on private.clinicorp_month_books (unit_id)
  where request_id is not null;
alter table private.clinicorp_month_books enable row level security;
revoke all on private.clinicorp_month_books from public, anon, authenticated, service_role;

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
    and (b.checked_at is null or b.last_error is not null or b.checked_at <= ts - case
      when m.d::date = curr then interval '1 hour'
      when m.d = curr - interval '1 month' then interval '6 hours'
      else interval '7 days' end)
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

-- Aceita somente os campos agregados do parser. Confere também os totais
-- em centavos, os dias distintos e o recorte da janela efetivamente solicitada.
create or replace function private.valid_month_book(doc jsonb, first_day date, last_day date)
returns boolean language plpgsql immutable security invoker set search_path = '' as $$
declare
  keys text[] := array['salesCents','inCents','outCents','forecastInCents','forecastOutCents','methods','days','expenses'];
  valid boolean;
  income numeric;
  outflow numeric;
  expenses numeric;
begin
  if jsonb_typeof(doc) is distinct from 'object' or not (doc ?& keys) or doc - keys <> '{}'::jsonb
    or jsonb_typeof(doc->'methods') <> 'object'
    or jsonb_typeof(doc->'days') <> 'array' or jsonb_typeof(doc->'expenses') <> 'array'
    or jsonb_array_length(doc->'days') > 31 or jsonb_array_length(doc->'expenses') > 10000
    then return false; end if;
  if exists (
    select from jsonb_each(doc - array['methods','days','expenses']) x
    where x.value::text !~ '^[0-9]{1,16}$' or x.value > '9007199254740991'::jsonb
  ) or exists (
    select from jsonb_each(doc->'methods') x
    where x.key not in ('cash','bank_slip','credit_card','debit_card','check','transfer','health_insurance')
      or (x.value <> 'null'::jsonb and
        (x.value::text !~ '^[0-9]{1,16}$' or x.value > '9007199254740991'::jsonb))
  ) then return false; end if;

  select count(*) = count(distinct d->>'day') and coalesce(bool_and((
      d - array['day','inCents','outCents'] = '{}'::jsonb
      and (d->>'day') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      and (d->>'day')::date between first_day and last_day
      and (d->'inCents')::text ~ '^[0-9]{1,16}$' and (d->'outCents')::text ~ '^[0-9]{1,16}$'
    ) is true), true), coalesce(sum((d->>'inCents')::numeric),0), coalesce(sum((d->>'outCents')::numeric),0)
  into valid, income, outflow from jsonb_array_elements(doc->'days') d;
  if not valid or income <> (doc->>'inCents')::numeric or outflow <> (doc->>'outCents')::numeric
    then return false; end if;
  select coalesce(bool_and((
      e - array['day','category','competence','cents'] = '{}'::jsonb
      and (e->>'day') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      and (e->>'day')::date between first_day and last_day
      and jsonb_typeof(e->'category') = 'string' and char_length(btrim(e->>'category')) between 1 and 120
      and (e->>'category') !~ '[[:cntrl:]]'
      and (e->'competence' = 'null'::jsonb or ((e->>'competence') ~ '^[0-9]{4}-[0-9]{2}-01$'
        and (e->>'competence')::date is not null))
      and (e->'cents')::text ~ '^[0-9]{1,16}$'
    ) is true), true), coalesce(sum((e->>'cents')::numeric),0)
  into valid, expenses from jsonb_array_elements(doc->'expenses') e;
  return valid and expenses = outflow;
exception when data_exception then
  return false;
end;
$$;
revoke all on function private.valid_month_book(jsonb,date,date) from public, anon, authenticated, service_role;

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
    payload = p_payload, through_day = job.request_end, checked_at = clock_timestamp(),
    last_error = null, retry_at = null, pause_until = null
    where unit_id = job.unit_id and period = job.period;
  return true;
end;
$$;

create or replace function public.claim_month_book(p_unit_code text)
returns jsonb language sql volatile security invoker set search_path = '' as $$
  select private.claim_month_book(p_unit_code);
$$;
create or replace function public.finish_month_book(
  p_token uuid, p_start date, p_payload jsonb, p_error text, p_retry integer
) returns boolean language sql volatile security invoker set search_path = '' as $$
  select private.finish_month_book(p_token,p_start,p_payload,p_error,p_retry);
$$;
revoke all on function public.claim_month_book(text), private.claim_month_book(text),
  public.finish_month_book(uuid,date,jsonb,text,integer), private.finish_month_book(uuid,date,jsonb,text,integer)
  from public, anon, authenticated, service_role;
grant execute on function public.claim_month_book(text), private.claim_month_book(text),
  public.finish_month_book(uuid,date,jsonb,text,integer), private.finish_month_book(uuid,date,jsonb,text,integer)
  to service_role;
notify pgrst,'reload schema';
