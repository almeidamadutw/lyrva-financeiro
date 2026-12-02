-- Execuções vindas da Central são identificadas de forma durável. A reserva
-- ocorre antes de qualquer alteração ou envio de convite/código.
create table if not exists public.central_support_operations (
  operation_id uuid primary key,
  central_actor_id uuid not null,
  central_ticket_id uuid not null,
  unit_id bigint not null references public.units(id) on delete restrict,
  action text not null check (action in (
    'account.create', 'account.update', 'account.code', 'integration.update', 'integration.check'
  )),
  state text not null default 'running' check (state in ('running', 'completed', 'failed')),
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

alter table public.central_support_operations enable row level security;
revoke all on public.central_support_operations from public, anon, authenticated;
grant select, insert, update on public.central_support_operations to service_role;

alter table public.access_management_events
  drop constraint if exists access_management_events_action_check;
alter table public.access_management_events
  add constraint access_management_events_action_check
  check (action in ('invite', 'recovery', 'deactivate', 'reactivate', 'update'));

create or replace function public.central_support_update_account(
  p_operation_id uuid,
  p_lyvra_support_id uuid,
  p_profile_id uuid,
  p_name text,
  p_role text,
  p_operational_area text,
  p_status text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_op public.central_support_operations%rowtype;
  v_profile public.profiles%rowtype;
  v_assigned_units integer;
  v_is_active boolean := p_status = 'active';
  v_action text;
begin
  select * into v_op from public.central_support_operations
  where operation_id = p_operation_id and action = 'account.update' and state = 'running';
  if not found or not exists (
    select 1 from public.profiles as actor
    join public.profile_units as membership on membership.user_id = actor.user_id
    where actor.user_id = p_lyvra_support_id and actor.role = 'suporte'
      and actor.is_active and membership.unit_id = v_op.unit_id
  ) then
    raise exception using errcode = '42501', message = 'Operação de suporte sem autorização.';
  end if;

  if p_name is null or char_length(btrim(p_name)) not between 2 and 120
    or p_status is null or p_status not in ('active', 'inactive')
    or p_role is null or p_role not in ('membro', 'gestora', 'ceo')
    or p_operational_area is null
    or (p_role = 'membro' and p_operational_area not in ('none', 'reminders', 'collections', 'invoices'))
    or (p_role <> 'membro' and p_operational_area <> 'management') then
    raise exception using errcode = '22023', message = 'Confira os dados da conta.';
  end if;

  select * into v_profile from public.profiles
  where user_id = p_profile_id and role <> 'suporte'
    and exists (
      select 1 from public.profile_units
      where user_id = p_profile_id and unit_id = v_op.unit_id
    )
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Conta não encontrada para esta unidade.';
  end if;

  select count(*) into v_assigned_units from public.profile_units where user_id = p_profile_id;
  if v_assigned_units <> 1 then
    raise exception using errcode = 'P0001', message = 'A conta possui mais de uma unidade. A alteração exige aprovação para todas as unidades vinculadas.';
  end if;

  -- O vínculo de responsável por cobranças/lembretes pertence à operação
  -- financeira da unidade e não é transferido por uma alteração de perfil.
  if ((v_profile.is_active and not v_is_active) or p_operational_area <> v_profile.operational_area)
    and exists (
      select 1 from public.units where id = v_op.unit_id
        and (collection_assignee_user_id = p_profile_id or payment_reminder_assignee_user_id = p_profile_id)
    ) then
    raise exception using errcode = 'P0001', message = 'A conta é responsável por uma rotina financeira. Transfira essa responsabilidade antes de alterar acesso ou rotina.';
  end if;

  update public.profiles
    set full_name = btrim(p_name), role = p_role, operational_area = p_operational_area,
        is_active = v_is_active, updated_at = now()
  where user_id = p_profile_id;

  v_action := case when v_profile.is_active and not v_is_active then 'deactivate'
    when not v_profile.is_active and v_is_active then 'reactivate' else 'update' end;
  insert into public.access_management_events (
    action, target_user_id, target_username, unit_id, requested_by, metadata
  ) values (
    v_action, p_profile_id, coalesce(v_profile.username, 'conta-sem-login'),
    v_op.unit_id, p_lyvra_support_id,
    jsonb_build_object(
      'actor_id', v_op.central_actor_id, 'ticket_id', v_op.central_ticket_id,
      'operation_id', v_op.operation_id
    )
  );
  return true;
end;
$$;

create or replace function public.central_support_set_whatsapp_template(
  p_unit_id bigint, p_template text, p_waba_id text, p_phone_id text
)
returns boolean
language sql
security definer
set search_path = ''
as $$
  with changed as (
    update public.integration_connections as connection
    set non_secret_config = connection.non_secret_config || jsonb_build_object(
      'template_boleto_d1', p_template, 'template_boleto_d1_status', 'APPROVED', 'template_language', 'pt_BR'
    ), updated_at = now()
    where connection.provider = 'whatsapp' and connection.unit_id = p_unit_id
      and connection.non_secret_config->>'waba_id' = p_waba_id
      and connection.non_secret_config->>'phone_number_id' = p_phone_id
      and char_length(p_template) between 1 and 512
      and p_template ~ '^[a-z0-9_]+$'
    returning 1
  )
  select exists (select 1 from changed)
$$;

create or replace function public.central_support_link_clinicorp(
  p_unit_id bigint, p_connection_id bigint, p_config jsonb, p_secret_reference text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.units
    set clinicorp_business_id = nullif(p_config->>'business_id', ''), updated_at = now()
    where id = p_unit_id and is_active;
  if not found then
    raise exception using errcode = 'P0002', message = 'Unidade ativa não localizada.';
  end if;
  update public.integration_connections
    set status = 'connected', non_secret_config = p_config,
      secret_reference = p_secret_reference, last_error = null, updated_at = now()
    where id = p_connection_id and unit_id = p_unit_id and provider = 'clinicorp';
  if not found then
    raise exception using errcode = 'P0002', message = 'Integração não localizada na unidade.';
  end if;
  return true;
end;
$$;

revoke all on function public.central_support_update_account(uuid,uuid,uuid,text,text,text,text),
  public.central_support_set_whatsapp_template(bigint,text,text,text),
  public.central_support_link_clinicorp(bigint,bigint,jsonb,text) from public, anon, authenticated;
grant execute on function public.central_support_update_account(uuid,uuid,uuid,text,text,text,text),
  public.central_support_set_whatsapp_template(bigint,text,text,text),
  public.central_support_link_clinicorp(bigint,bigint,jsonb,text) to service_role;
