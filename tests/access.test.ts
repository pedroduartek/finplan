import { Hono } from 'hono';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { accessGuard, type Jwk } from '../src/worker/access';
import { createAccessSigner, part, type AccessSigner } from './fakes';

const AUD = 'aud-1';
let signer: AccessSigner;
let jwk: Jwk;
let n = 0;

beforeAll(async () => {
  signer = await createAccessSigner(AUD);
  jwk = signer.jwk;
});

const sign = (claims: Record<string, unknown>, team: string, kid?: string, alg?: string) => signer.sign(claims, team, kid, alg);

function setup(opts: { audience?: string; allowedEmails?: string | null; keys?: Jwk[]; load?: () => Promise<Jwk[]> } = {}) {
  const team = `t${++n}.example.com`;
  const app = new Hono();
  app.use(
    '*',
    accessGuard({
      teamDomain: team,
      audience: opts.audience ?? AUD,
      allowedEmails: opts.allowedEmails === null ? (undefined as unknown as string) : (opts.allowedEmails ?? 'a@example.com'),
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
  it('denies everything when the allowedEmails secret is not set', async () => {
    const { team, app } = setup({ allowedEmails: null });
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
    await expectDenied(await call(app, { 'Cf-Access-Jwt-Assertion': `${head}.${part(null)}.AAAA` }));
    await expectDenied(await call(app, { 'Cf-Access-Jwt-Assertion': `${head}.%%%.AAAA` }));
    const failing = setup({ load: async () => { throw new Error('down'); } });
    await expectDenied(await call(failing.app, { 'Cf-Access-Jwt-Assertion': await sign({}, failing.team) }));
  });
});
