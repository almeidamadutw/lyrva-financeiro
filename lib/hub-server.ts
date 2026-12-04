import 'server-only';
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { validateLocalScope } from './hub-scope';
import { ensureNativeIdentity } from './hub-provision';

import {app, HubError} from './hub-contract.mjs';
export {app, HubError};
const sessionName = '__Host-lyvra-hub';
const flowName = '__Host-lyvra-hub-flow';
const cookieOptions = { secure: true, httpOnly: true, path: '/', sameSite: 'none' as const, partitioned: true };
const headers = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' };
export type Provision = {kind: 'new'; area?: string; tenantId?: string; laboratoryId?: string};
export type Grant = { app: string; subject: string; units: string[]; role: string; provision?: Provision | null };
export type HubIdentity = {id: string; username: string; displayName: string; isSupport?: boolean};
type ResponseData = { user: HubIdentity; grant: Grant; token?: string; expiresAt: string };
type Session = { token: string; native: string; userId: string; subject: string; until: number };
type Flow = { verifier: string; state: string; until: number; integrations: boolean };

export function hubOrigin() {
  const url = new URL(process.env.CEO_HUB_ORIGIN || 'https://cc-one-hub.vercel.app');
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new HubError(503);
  return url.origin;
}
function secret() {
  const value = process.env.CEO_HUB_CLIENT_SECRET;
  if (!value || value.length < 32) throw new HubError(503);
  return value;
}
function cookieKey(name: string) {
  return Buffer.from(hkdfSync('sha256', secret(), app, name, 32));
}
function seal(name: string, data: Session | Flow) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', cookieKey(name), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}
function read<T extends {until: number}>(name: string, value?: string): T {
  if (!value || value.length > 4000) throw new HubError(401);
  try {
    const buffer = Buffer.from(value, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', cookieKey(name), buffer.subarray(0,12));
    decipher.setAuthTag(buffer.subarray(12,28));
    const body = Buffer.concat([decipher.update(buffer.subarray(28)), decipher.final()]);
    const data = JSON.parse(body.toString('utf8')) as T;
    if (!Number.isFinite(data.until) || data.until <= Date.now()) throw new HubError(401);
    return data;
  } catch { throw new HubError(401); }
}
async function hub(action: 'exchange' | 'introspect', values: Record<string,string>) {
  const response = await fetch(hubOrigin() + '/api/hub?action=' + action, {
    method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10000),
    headers: { Authorization: 'Bearer ' + secret(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ app, ...values })
  });
  if (!response.ok) throw new HubError([400,401,403].includes(response.status) ? response.status : 503);
  const data = await response.json() as ResponseData;
  if (data.grant?.app !== app || !data.user?.id || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(data.grant.subject) ||
      !Array.isArray(data.grant.units) || !data.grant.units.length || !data.grant.units.every(unit => typeof unit === 'string')) throw new HubError(403);
  return data;
}
const options = { auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false} };
export function databaseConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://mzungwfjrhauyirmjvxi.supabase.co';
  const publicKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_1gGk2olbCOJWm2zvZACoAw_7i3iOYZK';
  return { url, publicKey };
}
export function adminClient() {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) throw new HubError(503);
  return createClient(databaseConfig().url, process.env.SUPABASE_SERVICE_ROLE_KEY, options);
}
export async function authorizedSession() {
  const session = read<Session>(sessionName, (await cookies()).get(sessionName)?.value);
  const { user, grant } = await hub('introspect', {token: session.token});
  if (session.userId !== user.id || session.subject !== grant.subject) throw new HubError(403);
  await validateLocalScope(adminClient(), grant);
  return { subject: grant.subject, role: grant.role, isHubSupport: user.isSupport === true, native: session.native };
}
export function failure(error: unknown) {
  const status = error instanceof HubError ? error.status : 503;
  const message = status === 401 ? 'Sessão encerrada. Abra novamente pelo Hub.' :
    status === 409 ? 'O perfil operacional já existe ou está em conflito. Peça ao suporte para conferir o vínculo.' :
    status === 403 ? 'Seu perfil ou suas unidades não estão liberados. Fale com o suporte do Hub.' :
    'Não foi possível iniciar o acesso. Tente novamente pelo Hub.';
  return new NextResponse(message, { status, headers });
}
export async function start(request: Request) {
  try {
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(48).toString('base64url');
    const target = new URL('/api/hub', hubOrigin());
    target.search = new URLSearchParams({action:'authorize', app, state,
      challenge: createHash('sha256').update(verifier).digest('base64url')}).toString();
    const response = NextResponse.redirect(target);
    const integrations = new URL(request.url).searchParams.get('view') === 'integracoes';
    response.cookies.set(flowName, seal(flowName, { verifier, state, until: Date.now()+300000, integrations }), { ...cookieOptions, maxAge: 300 });
    Object.entries(headers).forEach(([k,v]) => response.headers.set(k,v));
    return response;
  } catch (error) { return failure(error); }
}
export async function callback(request: Request) {
  try {
    const store = await cookies();
    const flow = read<Flow>(flowName, store.get(flowName)?.value);
    const params = new URL(request.url).searchParams;
    const state = params.get('state') || '';
    if (state.length !== flow.state.length || !/^[a-zA-Z0-9_-]+$/.test(state) || !timingSafeEqual(Buffer.from(state),Buffer.from(flow.state))) throw new HubError(401);
    const code = params.get('code');
    if (!code || code.length > 512) throw new HubError(401);
    const data = await hub('exchange', { code, verifier: flow.verifier });
    if (flow.integrations && (data.user.isSupport !== true || data.grant.role !== 'suporte')) throw new HubError(403);
    if (!data.token || !Number.isFinite(Date.parse(data.expiresAt))) throw new HubError(401);
    const admin = adminClient();
    const identity = await ensureNativeIdentity(admin, data.grant, data.user);
    await validateLocalScope(admin, data.grant);
    const email = identity.email;
    if (!email || identity.id !== data.grant.subject) throw new HubError(403);
    const link = await admin.auth.admin.generateLink({type:'magiclink', email});
    if (link.error || link.data.user.id !== data.grant.subject) throw new HubError(403);
    const {url, publicKey} = databaseConfig();
    const auth = createClient(url, publicKey, options);
    const {data: login, error} = await auth.auth.verifyOtp({token_hash: link.data.properties.hashed_token, type:'magiclink'});
    if (error || login.user?.id !== data.grant.subject || !login.session?.expires_at) throw new HubError(403);
    const until = Math.min(Date.parse(data.expiresAt), login.session.expires_at * 1000);
    const claims = JSON.parse(Buffer.from(login.session.access_token.split('.')[1], 'base64url').toString('utf8'));
    if (typeof claims.session_id !== 'string' || claims.sub !== data.grant.subject) throw new HubError(403);
    const registered = await admin.rpc('hub_register_native_session', {
      p_session: claims.session_id, p_subject: data.grant.subject, p_until: new Date(until).toISOString()
    });
    if (registered.error) throw new HubError(503);
    const value = seal(sessionName, {token: data.token, native: login.session.access_token, userId: data.user.id, subject: data.grant.subject, until});
    if (until <= Date.now() || value.length > 3800) throw new HubError(503);
    const response = NextResponse.redirect(new URL(flow.integrations ? '/hub/integracoes' : '/', request.url), 303);
    response.cookies.set(sessionName, value, {...cookieOptions, expires: new Date(until)});
    response.cookies.set(flowName, '', {...cookieOptions, maxAge:0});
    Object.entries(headers).forEach(([k,v]) => response.headers.set(k,v));
    return response;
  } catch(error) { return failure(error); }
}
