import type { Jwk } from '../src/worker/access';
import type { R2Like } from '../src/worker/r2-store';

interface Stored { text: string; etag: string; size: number }

/** In-memory bucket with etags, preconditions and paged listing (2 per page). */
export class FakeBucket implements R2Like {
  readonly objects = new Map<string, Stored>();
  /** Runs right before every put: lets a test change the bucket between a get and a put. */
  beforePut: ((key: string) => void) | null = null;
  puts: string[] = [];
  private counter = 0;

  async get(key: string) {
    const found = this.objects.get(key);
    if (!found) return null;
    return { etag: found.etag, text: async () => found.text };
  }

  async put(key: string, value: string, options?: { onlyIf?: { etagMatches?: string; etagDoesNotMatch?: string } }) {
    this.beforePut?.(key);
    const current = this.objects.get(key);
    const onlyIf = options?.onlyIf;
    if (onlyIf?.etagMatches !== undefined && current?.etag !== onlyIf.etagMatches) return null;
    if (onlyIf?.etagDoesNotMatch !== undefined && current && (onlyIf.etagDoesNotMatch === '*' || current.etag === onlyIf.etagDoesNotMatch)) return null;
    const stored = { text: value, etag: `etag-${++this.counter}`, size: value.length };
    this.objects.set(key, stored);
    this.puts.push(key);
    return { etag: stored.etag };
  }

  async list(options: { prefix: string; cursor?: string }) {
    const keys = [...this.objects.keys()].filter((key) => key.startsWith(options.prefix)).sort();
    const start = options.cursor ? Number(options.cursor) : 0;
    const page = keys.slice(start, start + 2);
    const truncated = start + 2 < keys.length;
    return {
      objects: page.map((key) => ({ key, size: this.objects.get(key)!.size })),
      truncated,
      cursor: truncated ? String(start + 2) : undefined,
    };
  }

  async delete(keys: string | string[]) {
    for (const key of Array.isArray(keys) ? keys : [keys]) this.objects.delete(key);
  }
}

export interface AccessSigner {
  jwk: Jwk;
  /** Signs an Access-like token for `team`; a claim set to undefined is left out. */
  sign(claims: Record<string, unknown>, team: string, kid?: string, alg?: string): Promise<string>;
}

const enc = new TextEncoder();
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
/** Base64url of the JSON of a value, as in a JWT segment. */
export const part = (o: unknown) => b64(enc.encode(JSON.stringify(o)));

/** A fresh RSA key pair that signs tokens the way Cloudflare Access does (RS256, key id k1). */
export async function createAccessSigner(audience: string, email = 'a@example.com'): Promise<AccessSigner> {
  const pair = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const raw = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as { n: string; e: string };
  return {
    jwk: { kid: 'k1', kty: 'RSA', n: raw.n, e: raw.e },
    async sign(claims, team, kid = 'k1', alg = 'RS256') {
      const now = Math.floor(Date.now() / 1000);
      const head = part({ alg, kid });
      const all = { aud: [audience], iss: `https://${team}`, exp: now + 300, email, ...claims };
      const body = part(Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined)));
      const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, enc.encode(`${head}.${body}`));
      return `${head}.${body}.${b64(new Uint8Array(sig))}`;
    },
  };
}
