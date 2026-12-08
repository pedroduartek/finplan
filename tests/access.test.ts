import { Hono } from 'hono';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { accessGuard, type Jwk } from '../src/worker/access';

const AUD = 'aud-1';
const enc = new TextEncoder();
let pair: CryptoKeyPair;
let jwk: Jwk;
let n = 0;

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const part = (o: unknown) => b64(enc.encode(JSON.stringify(o)));

beforeAll(async () => {
  pair = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const raw = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as { n: string; e: string };
  jwk = { kid: 'k1', kty: 'RSA', n: raw.n, e: raw.e };
});

async function sign(claims: Record<string, unknown>, team: string, kid = 'k1', alg = 'RS256'): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const head = part({ alg, kid });
  const body = part(Object.fromEntries(Object.entries({ aud: [AUD], iss: `https://${team}`, exp: now + 300, email: 'a@example.com', ...claims }).filter(([, v]) => v !== undefined)));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, enc.encode(`${head}.${body}`));
  return `${head}.${body}.${b64(new Uint8Array(sig))}`;
}

function setup(opts: { audience?: string; allowedEmails?: string; keys?: Jwk[]; load?: () => Promise<Jwk[]> } = {}) {
  const team = `t${++n}.example.com`;
  const app = new Hono();
  app.use(
    '*',
    accessGuard({
      teamDomain: team,
      audience: opts.audience ?? AUD,
      allowedEmails: opts.allowedEmails ?? 'a@example.com',
      load: opts.load ?? (async () => opts.keys ?? [jwk]),
    }),
  );
  app.get('/x', (c) => c.text('ok'));
  return { team, app };
}

const call = (app: Hono, headers: Record<string, string> = {}) => app.request('/x', { headers });
const expectDenied = async (res: Response) => {
  expect(res.status).toBe(403);
  expect(await res.json()).toEqual({ error: 'signed-out', message: 'Sessão terminada. Recarregue a página para entrar de novo.' });
};

describe('accessGuard', () => {
  it('lets a valid token from an allowed email through', async () => {
    const { team, app } = setup();
    const res = await call(app, { 'Cf-Access-Jwt-Assertion': await sign({}, team) });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('ok');
  });
  it('reads the token from the CF_Authorization cookie', async () => {
    const { team, app } = setup();
    const res = await call(app, { Cookie: `x=1; CF_Authorization=${await sign({}, team)}` });
    expect(res.status).toBe(200);
  });
  it('denies a missing token', async () => expectDenied(await call(setup().app)));
  it('denies a wrong audience', async () => {
    const { team, app } = setup();
    await expectDenied(await call(app, { 'Cf-Access-Jwt-Assertion': await sign({ aud: ['other'] }, team) }));
  });
  it('accepts a string audience', async () => {
    const { team, app } = setup();
    expect((await call(app, { 'Cf-Access-Jwt-Assertion': await sign({ aud: AUD }, team) })).status).toBe(200);
  });
  it('denies a wrong issuer', async () => {
    const { team, app } = setup();
    await expectDenied(await call(app, { 'Cf-Access-Jwt-Assertion': await sign({ iss: 'https://evil.example.com' }, team) }));
  });
  it('denies an expired token', async () => {
    const { team, app } = setup();
    const exp = Math.floor(Date.now() / 1000) - 600;
    await expectDenied(await call(app, { 'Cf-Access-Jwt-Assertion': await sign({ exp }, team) }));
  });
  it('denies an unknown kid after refetch', async () => {
    const { team, app } = setup();
    await expectDenied(await call(app, { 'Cf-Access-Jwt-Assertion': await sign({}, team, 'nope') }));
  });
  it('denies a tampered signature', async () => {
    const { team, app } = setup();
    const token = await sign({}, team);
    const [h, , s] = token.split('.');
    const forged = `${h}.${part({ aud: [AUD], iss: `https://${team}`, exp: 9999999999, email: 'a@example.com', x: 1 })}.${s}`;
    await expectDenied(await call(app, { 'Cf-Access-Jwt-Assertion': forged }));
  });
  it('denies an email that is not allowed', async () => {
    const { team, app } = setup({ allowedEmails: 'b@example.com' });
    await expectDenied(await call(app, { 'Cf-Access-Jwt-Assertion': await sign({}, team) }));
  });
  it('compares emails trimmed and case-insensitive', async () => {
    const { team, app } = setup({ allowedEmails: ' x@example.com , A@Example.com ' });
    expect((await call(app, { 'Cf-Access-Jwt-Assertion': await sign({ email: 'a@EXAMPLE.com' }, team) })).status).toBe(200);
  });
  it('denies everything when allowedEmails is empty', async () => {
    const { team, app } = setup({ allowedEmails: '' });
    await expectDenied(await call(app, { 'Cf-Access-Jwt-Assertion': await sign({}, team) }));
  });
  it('denies everything when audience is empty', async () => {
    const { team, app } = setup({ audience: '' });
    await expectDenied(await call(app, { 'Cf-Access-Jwt-Assertion': await sign({ aud: [''] }, team) }));
  });

  it('denies a token without exp', async () => {
    const { team, app } = setup();
    await expectDenied(await call(app, { 'Cf-Access-Jwt-Assertion': await sign({ exp: undefined }, team) }));
  });
  it('denies a future nbf', async () => {
    const { team, app } = setup();
    const nbf = Math.floor(Date.now() / 1000) + 600;
    await expectDenied(await call(app, { 'Cf-Access-Jwt-Assertion': await sign({ nbf }, team) }));
  });
  it.each(['none', 'HS256'])('denies alg %s', async (alg) => {
    const { team, app } = setup();
    await expectDenied(await call(app, { 'Cf-Access-Jwt-Assertion': await sign({}, team, 'k1', alg) }));
  });
  it('ignores a cookie with a longer name', async () => {
    const { team, app } = setup();
    await expectDenied(await call(app, { Cookie: `xCF_Authorization=${await sign({}, team)}` }));
  });
  it('picks up a rotated key on a second load', async () => {
    const load = vi.fn<() => Promise<Jwk[]>>().mockResolvedValueOnce([]).mockResolvedValue([jwk]);
    const { team, app } = setup({ load });
    expect((await call(app, { 'Cf-Access-Jwt-Assertion': await sign({}, team) })).status).toBe(200);
    expect(load).toHaveBeenCalledTimes(2);
  });
  it('does not refetch certs for an unknown kid within 60 s', async () => {
    const load = vi.fn<() => Promise<Jwk[]>>().mockResolvedValue([jwk]);
    const { team, app } = setup({ load });
    await expectDenied(await call(app, { 'Cf-Access-Jwt-Assertion': await sign({}, team, 'nope') }));
    expect(load).toHaveBeenCalledTimes(2);
    await expectDenied(await call(app, { 'Cf-Access-Jwt-Assertion': await sign({}, team, 'nope') }));
    expect(load).toHaveBeenCalledTimes(2);
  });
  it('denies when the allowed list has only separators', async () => {
    const { team, app } = setup({ allowedEmails: ' , ' });
    await expectDenied(await call(app, { 'Cf-Access-Jwt-Assertion': await sign({}, team) }));
  });
  it('denies a non-string email', async () => {
    const { team, app } = setup();
    await expectDenied(await call(app, { 'Cf-Access-Jwt-Assertion': await sign({ email: 5 }, team) }));
  });
  it('denies garbage and null payloads, and a failing certs load', async () => {
    const { team, app } = setup();
    const good = await sign({}, team);
    const head = good.split('.')[0];
    await expectDenied(await call(app, { 'Cf-Access-Jwt-Assertion': `${head}.${b64(enc.encode('null'))}.AAAA` }));
    await expectDenied(await call(app, { 'Cf-Access-Jwt-Assertion': `${head}.%%%.AAAA` }));
    const failing = setup({ load: async () => { throw new Error('down'); } });
    await expectDenied(await call(failing.app, { 'Cf-Access-Jwt-Assertion': await sign({}, failing.team) }));
  });
});
