import MetaWhatsappReview from '@/components/whatsapp-meta-review';
import { IntegrationsView } from '@/components/lyvra-app';
import { Toaster } from '@/components/ui/sonner';
import { redirect } from 'next/navigation';
import { authorizedSession, HubError, hubOrigin } from '@/lib/hub-server';
export const dynamic = 'force-dynamic';
export default async function Integrations() {
  let allowed = false;
  try { const session = await authorizedSession(); allowed = session.role === 'suporte' && session.isHubSupport; }
  catch (error) {
    if (error instanceof HubError && error.status === 401) redirect('/api/hub/start?view=integracoes');
    return <p role="alert">Integrações indisponíveis para este acesso.</p>;
  }
  if (!allowed) redirect(hubOrigin() + '/suporte/');
  return <main className="p-4"><Toaster /><IntegrationsView /><details className="mt-6"><summary className="cursor-pointer p-3 font-semibold">Teste da API do WhatsApp para revisão da Meta</summary><MetaWhatsappReview /></details></main>;
}
