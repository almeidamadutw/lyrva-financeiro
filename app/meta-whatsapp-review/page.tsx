import { redirect } from 'next/navigation';
import { hubOrigin } from '@/lib/hub-server';
export const dynamic = 'force-dynamic';
export default function Page() { redirect(hubOrigin() + '/suporte/?aba=integracoes'); }
