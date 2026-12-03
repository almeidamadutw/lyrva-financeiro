-- Activate on the isolated Hub pilot first. This gates authenticated PostgREST calls,
-- including the native clients used by the clinical functions. Scheduled service jobs retain their roles.
create schema if not exists private;
create table if not exists private.hub_native_sessions (
  session_id uuid primary key references auth.sessions(id) on delete cascade,
  subject uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null
);
alter table private.hub_native_sessions enable row level security;
revoke all on private.hub_native_sessions from public, anon, authenticated;

create or replace function public.hub_register_native_session(p_session uuid, p_subject uuid, p_until timestamptz)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if p_until is null or p_until <= now()
     or not exists (select 1 from auth.sessions s where s.id=p_session and s.user_id=p_subject)
  then raise exception 'Invalid native session'; end if;
  delete from private.hub_native_sessions where expires_at <= now();
  insert into private.hub_native_sessions(session_id,subject,expires_at)
    values (p_session,p_subject,p_until);
end;
$$;
revoke all on function public.hub_register_native_session(uuid,uuid,timestamptz) from public, anon, authenticated;
grant execute on function public.hub_register_native_session(uuid,uuid,timestamptz) to service_role;

create or replace function public.require_hub_native_session()
returns void language plpgsql stable security definer set search_path = ''
as $$
begin
  if (auth.jwt()->>'role') = 'authenticated' and not exists (
    select 1 from private.hub_native_sessions where subject=auth.uid()
      and session_id=(auth.jwt()->>'session_id')::uuid and expires_at>now()
  ) then raise insufficient_privilege using message='Abra o aplicativo pelo CEO Club Hub.'; end if;
end;
$$;
revoke all on function public.require_hub_native_session() from public;
grant execute on function public.require_hub_native_session() to anon, authenticated, service_role;

do $$
begin
  if exists(select 1 from pg_db_role_setting c, unnest(c.setconfig) s
    where c.setrole=(select oid from pg_roles where rolname='authenticator')
      and s like 'pgrst.db_pre_request=%' and split_part(s,'=',2) not in ('','public.require_hub_native_session'))
  then raise exception 'Preserve the existing PostgREST pre-request hook and compose it with require_hub_native_session before cutover.'; end if;
end;
$$;
alter role authenticator set pgrst.db_pre_request='public.require_hub_native_session';
notify pgrst, 'reload config';
notify pgrst, 'reload schema';
