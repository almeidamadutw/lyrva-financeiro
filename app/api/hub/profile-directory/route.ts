import { createHash, timingSafeEqual } from 'node:crypto';
import { adminClient, app } from '@/lib/hub-server';

export const dynamic = 'force-dynamic';
const headers = {'Cache-Control':'private, no-store'};
const fail = (status: number) => Response.json({error:'Consulta indisponível.'},{status,headers});
const hash = (value:string) => createHash('sha256').update(value).digest();

export async function POST(request: Request) {
  const secret = process.env.CEO_HUB_CLIENT_SECRET;
  if (!secret || secret.length < 32) return fail(503);
  const supplied = request.headers.get('Authorization') ?? '';
  if (request.headers.has('Origin') || !timingSafeEqual(hash('Bearer '+secret),hash(supplied))) return fail(401);
  if (Number(request.headers.get('Content-Length')) > 2048) return fail(400);
  let input;
  try {
    const body = await request.text();
    if (body.length > 2048) return fail(400);
    input = JSON.parse(body);
  } catch { return fail(400); }
  if (input?.app !== app || typeof input.search !== 'string' || typeof input.unit !== 'string') return fail(400);
  const term = input.search.trim();
  const unit = input.unit.trim();
  if (term.length < 2 || term.length > 80 || !unit || unit.length > 100) return fail(400);
  try {
    const result = await adminClient().rpc('hub_find_profiles',{p_search:term,p_unit:unit});
    if (result.error || !Array.isArray(result.data)) return fail(503);
    return Response.json({profiles:result.data},{headers});
  } catch { return fail(503); }
}
