import type { SupabaseClient } from '@supabase/supabase-js';
import { HubError, type Grant } from './hub-server';

function matchesUnit(units: string[], id: string, value: string) {
  const canonical = value.toLowerCase().trim().replace(/[ -]+/g, '_');
  const code = canonical === 'salto_de_pirapora' ? 'salto' : canonical;
  return units.some(unit => {
    const granted = unit.trim().toLowerCase().replace(/[ -]+/g,'_');
    return granted === id || (granted === 'salto_de_pirapora' ? 'salto' : granted) === code;
  });
}

export async function validateLocalScope(admin: SupabaseClient, grant: Grant) {
  const profile = await admin.from('profiles').select('role').eq('user_id',grant.subject).eq('is_active',true).maybeSingle();
  if (profile.error) throw new HubError(503);
  if (!profile.data || profile.data.role !== grant.role) throw new HubError(403);
  // Support integration controls act across both units. Other roles retain native assignments.
  const result = grant.role === 'suporte'
    ? await admin.from('units').select('id,code').eq('is_active',true)
    : await admin.from('profile_units').select('unit:units!inner(id,code,is_active)').eq('user_id',grant.subject).eq('unit.is_active',true);
  if (result.error) throw new HubError(503);
  const units = (result.data ?? []).flatMap((row: Record<string,unknown>) => 'unit' in row ? [row.unit].flat() : [row]) as {id:number;code:string}[];
  if (!units.length || !units.every(row => matchesUnit(grant.units,String(row.id),row.code))) throw new HubError(403);
}
