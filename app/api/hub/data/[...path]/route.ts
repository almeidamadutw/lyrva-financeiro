import { authorizedSession, databaseConfig, failure, HubError } from '@/lib/hub-server';
export const dynamic = 'force-dynamic';

const tables = new Set([
  'collection_cases', 'collection_interactions', 'financial_tasks', 'installments', 'invoice_queue',
  'patient_directory', 'patient_settlement_status', 'patients', 'payment_plans', 'professional_attendance',
  'professional_attendance_history', 'professional_pay_profiles', 'professional_pay_rules', 'profiles', 'units'
]);
const tableWrites: Record<string, string[]> = {
  patients: ['PATCH'], financial_tasks: ['PATCH'], collection_cases:['POST','PATCH'], collection_interactions:['POST']
};
const procedures = new Set([
  'approve_professional_attendance','get_boleto_reminder_payers','get_boleto_reminder_preflight',
  'get_clinicorp_case_verification','get_clinicorp_collection_reconciliation','get_clinicorp_sync_status',
  'get_collection_analytics','get_collection_contact_context','get_collection_queue_filtered',
  'get_overdue_boleto_count_map','get_pending_professional_pay_approvals','get_professional_pay_units',
  'get_professional_procedure_prices','get_whatsapp_reminder_readiness','import_patients',
  'prepare_collection_import_targets','register_collection_interaction','request_clinicorp_case_verification',
  'request_clinicorp_settlement','save_professional_attendance','save_professional_pay_rule',
  'set_professional_pay_profile_archived'
]);
const supportFunctions = new Set([
  'clinicorp-sync','clinicorp-bootstrap','whatsapp-embedded-signup','whatsapp-meta-review-test',
  'whatsapp-reminder-internal-test','whatsapp-reminder-template-check'
]);

type Context = { params: Promise<{path: string[]}> };
async function relay(request: Request, { params }: Context) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  if (request.headers.get('X-Lyvra-Request') !== 'hub' || (origin && origin !== url.origin) ||
      request.headers.get('sec-fetch-site') === 'cross-site') return failure(new HubError(403));
  try {
    const { path } = await params;
    const session = await authorizedSession();
    const { url: database, publicKey } = databaseConfig();
    let target: URL;
    const [family, version, resource, procedure] = path;
    if (family === 'rest' && version === 'v1' &&
        ((path.length === 3 && tables.has(resource) && (['HEAD','GET'].includes(request.method) || tableWrites[resource]?.includes(request.method))) ||
        (path.length === 4 && resource === 'rpc' && procedures.has(procedure)))) {
      target = new URL('/' + path.join('/'), database);
    } else if (family === 'functions' && version === 'v1' && path.length === 3 &&
        request.method === 'POST' && supportFunctions.has(resource) && session.role === 'suporte' && session.isHubSupport) {
      target = new URL('/' + path.join('/'), database);
    } else if (path.join('/') === 'avera/entry-sales' && request.method === 'POST') {
      target = new URL('https://uurlfnpuorqunlbvybau.supabase.co/functions/v1/entry-sales');
    } else { throw new HubError(403); }
    target.search = url.search;
    const outbound = new Headers({Authorization:'Bearer ' + session.native});
    if (family !== 'avera') outbound.set('apikey', publicKey);
    if (family === 'functions') outbound.set('Origin',url.origin);
    for (const name of ['Accept','Content-Type','Prefer','Range','Range-Unit']) {
      const value = request.headers.get(name);
      if (value) outbound.set(name,value);
    }
    const response = await fetch(target,{
      method:request.method, headers:outbound, cache:'no-store', redirect:'error', signal:request.signal,
      body: ['HEAD','GET'].includes(request.method) ? undefined : await request.arrayBuffer()
    });
    const headers = new Headers({'Cache-Control':'private, no-store'});
    for (const name of ['Content-Type','Content-Range','Range-Unit','Preference-Applied']) {
      const value = response.headers.get(name);
      if (value) headers.set(name,value);
    }
    return new Response(response.body,{status:response.status,headers});
  } catch(error) {
    const result = failure(error);
    if (result.status === 401 || result.status === 403) result.headers.set('X-Hub-Access','ended');
    return result;
  }
}
export { relay as GET, relay as POST, relay as PATCH, relay as PUT, relay as DELETE, relay as HEAD };
