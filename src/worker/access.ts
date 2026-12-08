// Cloudflare Access signs in the person and adds a JWT to every request. The Worker checks that
// token itself, so nothing is served without a valid sign-in even if Access were misconfigured.
import type { MiddlewareHandler } from 'hono';

export interface Jwk {
  kid: string;
  kty: string;
  n: string;
  e: string;
}

export type KeyLoader = (teamDomain: string) => Promise<Jwk[]>;

export class AccessDenied extends Error {}

const KEYS_TTL_MS = 60 * 60 * 1000;
const CLOCK_SKEW_SECONDS = 60;
let cached: { team: string; at: number; keys: Map<string, CryptoKey> } | null = null;

async function loadKeysFromAccess(teamDomain: string): Promise<Jwk[]> {
  const res = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`Access certs: ${res.status}`);
  return ((await res.json()) as { keys: Jwk[] }).keys;
}

async function signingKeys(teamDomain: string, load: KeyLoader, refresh: boolean): Promise<Map<string, CryptoKey>> {
  if (!refresh && cached && cached.team === teamDomain && Date.now() - cached.at < KEYS_TTL_MS) return cached.keys;
  const keys = new Map<string, CryptoKey>();
  for (const jwk of await load(teamDomain)) {
    if (jwk.kty !== 'RSA') continue;
    keys.set(
      jwk.kid,
      await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']),
    );
  }
  cached = { team: teamDomain, at: Date.now(), keys };
  return keys;
}

function base64UrlBytes(part: string): Uint8Array<ArrayBuffer> {
  const base64 = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=');
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

function base64UrlJson<T>(part: string): T {
  return JSON.parse(new TextDecoder().decode(base64UrlBytes(part))) as T;
}

const denied = () => new AccessDenied('Acesso negado.');
const REFRESH_MIN_MS = 60 * 1000;

/** Checks signature (RS256), issuer, audience and time window. Returns the signed-in email. Only throws AccessDenied. */
export async function verifyAccessJwt(
  token: string,
  teamDomain: string,
  audience: string,
  load: KeyLoader = loadKeysFromAccess,
): Promise<string> {
  try {
    return await verify(token, teamDomain, audience, load);
  } catch (error) {
    throw error instanceof AccessDenied ? error : denied();
  }
}

async function verify(token: string, teamDomain: string, audience: string, load: KeyLoader): Promise<string> {
  const parts = token.split('.');
  if (parts.length !== 3) throw denied();
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];
  const header = base64UrlJson<{ alg?: string; kid?: string } | null>(headerPart);
  const payload = base64UrlJson<{ aud?: string | string[]; iss?: string; exp?: number; nbf?: number; email?: unknown } | null>(payloadPart);
  if (!header || !payload || header.alg !== 'RS256' || !header.kid) throw denied();

  const before = cached?.at;
  let key = (await signingKeys(teamDomain, load, false)).get(header.kid);
  // Access rotates its keys: an unknown key id refetches once, at most once a minute per team.
  const fetchedNow = cached?.at !== before;
  if (!key && (fetchedNow || Date.now() - (cached?.at ?? 0) >= REFRESH_MIN_MS)) {
    key = (await signingKeys(teamDomain, load, true)).get(header.kid);
  }
  if (!key) throw denied();

  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    base64UrlBytes(signaturePart),
    new TextEncoder().encode(`${headerPart}.${payloadPart}`),
  );
  if (!valid) throw denied();

  const now = Math.floor(Date.now() / 1000);
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audiences.includes(audience)) throw denied();
  if (payload.iss !== `https://${teamDomain}`) throw denied();
  if (typeof payload.exp !== 'number' || payload.exp < now - CLOCK_SKEW_SECONDS) throw denied();
  if (typeof payload.nbf === 'number' && payload.nbf > now + CLOCK_SKEW_SECONDS) throw denied();
  if (typeof payload.email !== 'string' || !payload.email) throw denied();
  return payload.email;
}

function tokenFrom(request: Request): string | null {
  const header = request.headers.get('Cf-Access-Jwt-Assertion');
  if (header) return header;
  const match = /(?:^|;\s*)CF_Authorization=([^;]+)/.exec(request.headers.get('Cookie') ?? '');
  return match?.[1] ?? null;
}

export function accessGuard(config: { teamDomain: string; audience: string; allowedEmails: string; load?: KeyLoader }): MiddlewareHandler {
  const allowed = (config.allowedEmails ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  const deny = (c: Parameters<MiddlewareHandler>[0]) =>
    c.json({ error: 'signed-out', message: 'Sessão terminada. Recarregue a página para entrar de novo.' }, 403);
  return async (c, next) => {
    if (!config.audience || allowed.length === 0) return deny(c);
    const token = tokenFrom(c.req.raw);
    if (!token) return deny(c);
    try {
      const email = await verifyAccessJwt(token, config.teamDomain, config.audience, config.load);
      if (!allowed.includes(email.trim().toLowerCase())) return deny(c);
    } catch {
      return deny(c);
    }
    await next();
  };
}
