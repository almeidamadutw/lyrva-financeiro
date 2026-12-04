create table private.hub_integration_bridge_config (
  singleton boolean primary key default true check (singleton),
  token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$')
);

alter table private.hub_integration_bridge_config enable row level security;
revoke all on private.hub_integration_bridge_config from public, anon, authenticated, service_role;

create function public.verify_hub_integration_bridge(p_token_hash text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from private.hub_integration_bridge_config
    where singleton and token_hash = p_token_hash
  );
$$;

revoke all on function public.verify_hub_integration_bridge(text) from public, anon, authenticated;
grant execute on function public.verify_hub_integration_bridge(text) to service_role;
