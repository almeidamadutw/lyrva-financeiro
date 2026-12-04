-- The Hub support server searches existing operating identities. Never expose this RPC to end users.
create or replace function public.hub_find_profiles(p_search text,p_unit text)
returns jsonb language sql stable security invoker set search_path = '' as $$
  with normal as (
    select lower(trim(p_search)) as term, case regexp_replace(lower(trim(p_unit)), '[ -]+','_','g')
      when 'salto_de_pirapora' then 'salto' else regexp_replace(lower(trim(p_unit)), '[ -]+','_','g') end as unit
  ), matches as (
    select candidate.* from normal cross join lateral (
    select p.user_id as subject, p.full_name as name, p.role, scope.units
    from public.profiles p
    cross join lateral (
      select array_agg(case u.code when 'salto_de_pirapora' then 'salto' else u.code end order by u.code) as units,
        bool_or(normal.unit in (u.id::text, u.code, case u.code when 'salto_de_pirapora' then 'salto' else u.code end)) as matches
      from public.units u where u.is_active and (p.role='suporte' or exists (
        select 1 from public.profile_units pu where pu.user_id=p.user_id and pu.unit_id=u.id
      ))
    ) scope
    where p.is_active and scope.matches
      and length(normal.term) between 2 and 80 and length(normal.unit) between 1 and 100
      and (strpos(lower(p.full_name),normal.term)>0 or strpos(lower(coalesce(p.username,'')),normal.term)>0)
      order by lower(p.full_name),subject limit 35
    ) candidate
  )
  select coalesce(jsonb_agg(jsonb_strip_nulls(to_jsonb(matches)) order by lower(name),subject),'[]'::jsonb) from matches;
$$;
revoke all on function public.hub_find_profiles(text,text) from public,anon,authenticated;
grant execute on function public.hub_find_profiles(text,text) to service_role;
