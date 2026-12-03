import type { SupabaseClient, User } from '@supabase/supabase-js';
import type { Grant, HubIdentity } from './hub-server';
import { app, HubError, matchesUnit } from './hub-contract.mjs';

const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function verifyBinding(identity: User, subject: string, owner: string) {
  if (identity.id !== subject || identity.app_metadata?.hub_account_id !== owner ||
      identity.app_metadata?.hub_app !== app || identity.app_metadata?.hub_subject !== subject) throw new HubError(409);
  return identity;
}
async function nativeSettings(admin: SupabaseClient, grant: Grant) {
  const area = grant.provision?.area;
  if (!['membro','ceo','suporte','gestora'].includes(grant.role) ||
      (grant.role === 'membro' ? !['collections','invoices','reminders'].includes(area ?? '') : area != null)) throw new HubError(403);
  const {data, error} = await admin.from('units').select('id,code').eq('is_active',true);
  if (error) throw new HubError(503);
  const units = data ?? [];
  const selected = units.filter(unit => matchesUnit(grant.units,String(unit.id),unit.code));
  if (!selected.length || (grant.role === 'suporte' && selected.length !== units.length) ||
      !grant.units.every(value => selected.some(unit => matchesUnit([value], String(unit.id), unit.code)))) throw new HubError(403);
  return {role:grant.role, area:area ?? (grant.role === 'suporte' ? 'support' : 'management'), units:selected.map(u => u.id)};
}

export async function ensureNativeIdentity(admin: SupabaseClient, grant: Grant, user: HubIdentity) {
  const lookup = await admin.auth.admin.getUserById(grant.subject);
  if (grant.provision == null) {
    if (lookup.error || !lookup.data.user) throw new HubError(403);
    return lookup.data.user;
  }
  if (grant.provision.kind !== 'new' || !uuid.test(user.id) || !uuid.test(grant.subject) ||
      typeof user.username !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,47}@ceoclubhub$/.test(user.username) ||
      typeof user.displayName !== 'string' || user.displayName.trim().length < 2) throw new HubError(403);
  if (lookup.data.user) return verifyBinding(lookup.data.user, grant.subject, user.id);
  if (lookup.error && lookup.error.status !== 404 && lookup.error.code !== 'user_not_found') throw new HubError(503);

  const username = user.username.split('@')[0];
  const nativeName = /^[a-z0-9][a-z0-9._-]{2,39}$/.test(username) ? username : 'hub-' + grant.subject.replaceAll('-','');
  const settings = await nativeSettings(admin,grant);
  const result = await admin.auth.admin.createUser({
    id: grant.subject, email: grant.subject + '@profiles.ceoclubhub.invalid', email_confirm: true,
    app_metadata: {hub_app:app, hub_account_id:user.id, hub_subject:grant.subject,
      hub_profile:{...settings, username:nativeName, name:user.displayName.trim().slice(0,100)}}
  });
  // The native profile is created by the local Auth insert trigger in the same transaction.
  // Recover only a previously committed account with the same immutable binding after ambiguous failures or races.
  const identity = result.data.user ?? (await admin.auth.admin.getUserById(grant.subject)).data.user;
  if (!identity) throw new HubError(409);
  return verifyBinding(identity,grant.subject,user.id);
}
