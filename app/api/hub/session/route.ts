import { authorizedSession, failure, HubError } from '@/lib/hub-server';
export const dynamic = 'force-dynamic';
export async function GET() {
  try {
    const session = await authorizedSession();
    if (session.role !== 'suporte' || !session.isHubSupport) throw new HubError(403);
    return new Response(null, {status:204, headers:{'Cache-Control':'private, no-store'}});
  } catch (error) { return failure(error); }
}
