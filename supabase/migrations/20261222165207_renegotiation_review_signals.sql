-- A payment on a suggested title is useful evidence for review. It does
-- not establish acceptance, a first installment or a person's performance.
create or replace function private.ra_list(p_unit_code text) returns jsonb
language plpgsql stable security definer set search_path='' set statement_timeout='12s' as $$
declare ids bigint[];
begin
  select array_agg(id) into ids from public.units where private.ra_allowed(id) and (p_unit_code is null or code=p_unit_code);
  if ids is null then raise exception 'Sem acesso à unidade.' using errcode='42501'; end if;
  return (
    with visible as materialized (
      select a as rec from private.ra_records a
      where a.unit_id=any(ids) and a.phase<>'dismissed' and a.day>=date '2026-01-01'
        and (a.phase<>'negotiating' or exists(select from public.collection_cases c where 'c:'||c.id=a.id
          and c.unit_id=a.unit_id and c.status='negotiating'
          and (select e.outcome from public.collection_interactions e where e.collection_case_id=c.id and e.unit_id=c.unit_id
            and e.outcome<>'note' order by e.occurred_at desc,e.id desc limit 1)='negotiation'))
    ), evidence as (
      select (v.rec).id,
        min(s.paid_day) filter(where s.state='paid' and s.paid_day>=(v.rec).day) as receipt,
        count(*) filter(where s.state='open' and s.due<(now() at time zone 'America/Sao_Paulo')::date) as overdue
      from visible v cross join lateral unnest((v.rec).suggested_ids) x
      cross join lateral (
        select b.state,b.paid_day,b.due from private.ra_source b
        where b.unit_id=(v.rec).unit_id and b.patient_key=(v.rec).patient_key and b.title=x limit 1
      ) s where (v.rec).phase='review'
        and not exists(select from private.ra_claims l where l.unit_id=(v.rec).unit_id and l.title=x)
      group by (v.rec).id
    )
    select jsonb_build_object('today',(now() at time zone 'America/Sao_Paulo')::date,
      'rows',coalesce(jsonb_agg(private.ra_row(v.rec) || jsonb_build_object(
        'suggestedPaidDay',e.receipt,'suggestedLate',coalesce(e.overdue,0))
        order by (v.rec).day desc,(v.rec).id),'[]'))
      from visible v left join evidence e on e.id=(v.rec).id
  );
end;
$$;
revoke all on function private.ra_list(text) from public,anon;
grant execute on function private.ra_list(text) to authenticated;
