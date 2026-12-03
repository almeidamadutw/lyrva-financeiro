import { redirect } from 'next/navigation';
import { LyvraApp } from '@/components/lyvra-app';
import { authorizedSession, HubError, hubOrigin } from '@/lib/hub-server';
export const dynamic = 'force-dynamic';
export default async function Home() {
  let subject: string;
  try { ({subject} = await authorizedSession()); }
  catch (error) {
    if (error instanceof HubError && error.status === 401) redirect('/api/hub/start');
    return <main role="alert">Não foi possível abrir o Financeiro. <a href={hubOrigin() + '/suporte/'} target="_top">Falar com suporte</a></main>;
  }
  return <LyvraApp subject={subject} workspace={hubOrigin() + '/espaco/'} />;
}
