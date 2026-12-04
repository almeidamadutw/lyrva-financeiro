import { callback } from '@/lib/hub-server';
export const dynamic = 'force-dynamic';
export function GET(request: Request) { return callback(request); }
