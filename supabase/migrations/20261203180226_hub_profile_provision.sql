-- GoTrue sets raw_app_meta_data from the admin API only. Account and operating profile commit together.
create or replace function private.create_hub_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  props jsonb := new.raw_app_meta_data->'hub_profile';
  target_units bigint[];
  member_role text := props->>'role';
  area text := props->>'area';
  local_name text := props->>'username';
begin
  if new.raw_app_meta_data->>'hub_subject' is distinct from new.id::text
     or (new.raw_app_meta_data->>'hub_account_id')::uuid is null
     or new.email is distinct from (new.id::text || '@profiles.ceoclubhub.invalid')
     or local_name is null or local_name !~ '^[a-z0-9][a-z0-9._-]{2,39}$'
     or coalesce(length(props->>'name'),0) not between 2 and 100
     or member_role is null or member_role not in ('suporte','ceo','gestora','membro')
     or area is null or (case when member_role='membro' then area not in ('invoices','collections','reminders')
                    when member_role='suporte' then area<>'support' else area<>'management' end)
     or jsonb_typeof(props->'units') is distinct from 'array'
  then raise exception 'Perfil do Hub inválido'; end if;

  select array_agg(distinct value::bigint order by value::bigint) into target_units
  from jsonb_array_elements_text(props->'units');
  if coalesce(cardinality(target_units),0)=0 or array_position(target_units,null) is not null
  then raise exception 'Selecione as unidades'; end if;
  perform 1 from public.units where id=any(target_units) and is_active order by id for update;
  if (select count(*) from public.units where id=any(target_units) and is_active) <> cardinality(target_units)
     or (member_role='suporte' and exists(select 1 from public.units where is_active and not (id=any(target_units))))
  then raise exception 'Unidades inválidas'; end if;
  if exists(select 1 from public.staff_invitations where lower(username)=local_name and status='pending')
  then raise exception 'Usuário em uso'; end if;

  insert into public.profiles(user_id,email,full_name,username,role,operational_area,last_unit_id,recovery_unit_id)
    values (new.id,new.email,props->>'name',local_name,member_role,area,target_units[1],target_units[1]);
  insert into public.profile_units(user_id,unit_id) select new.id,unnest(target_units);
  -- Keep the person already responsible for a queue. Fill only vacant assignments.
  if area='collections' then
    update public.units set collection_assignee_user_id=new.id where id=any(target_units) and collection_assignee_user_id is null;
  elsif area='reminders' then
    update public.units set payment_reminder_assignee_user_id=new.id where id=any(target_units) and payment_reminder_assignee_user_id is null;
  end if;
  return new;
end;
$$;
revoke all on function private.create_hub_profile() from public,anon,authenticated;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row
  when (new.email is distinct from (new.id::text || '@profiles.ceoclubhub.invalid')) execute function private.handle_new_auth_user();
drop trigger if exists on_hub_user_created on auth.users;
create trigger on_hub_user_created after insert on auth.users for each row
  when ((new.raw_app_meta_data->>'hub_app') = 'lyvra') execute function private.create_hub_profile();
-- GoTrue may attach admin-supplied app metadata *after* its initial auth.users
-- insert. Both statements belong to the same admin-create transaction.
drop trigger if exists on_hub_metadata_attached on auth.users;
create trigger on_hub_metadata_attached after update of raw_app_meta_data on auth.users for each row
  when (new.raw_app_meta_data->>'hub_app' = 'lyvra' and (old.raw_app_meta_data->>'hub_app') is distinct from 'lyvra')
  execute function private.create_hub_profile();
