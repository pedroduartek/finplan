import { beforeAll, describe, expect, it } from 'vitest';
import { exampleData } from '../src/domain/example';
import worker, { createWorkerApp, type Env } from '../src/worker/index';
import { createAccessSigner, FakeBucket, type AccessSigner } from './fakes';

const AUD = 'aud-worker';
const TEAM = 'team.example.com';
let signer: AccessSigner;

beforeAll(async () => {
  signer = await createAccessSigner(AUD);
});

function fakeEnv(overrides: Partial<Env> = {}): Env {
  return {
    DATA: new FakeBucket() as unknown as Env['DATA'],
    ASSETS: { fetch: async () => new Response('<html>', { headers: { 'Content-Type': 'text/html' } }) },
    ACCESS_TEAM_DOMAIN: TEAM,
    ACCESS_AUD: AUD,
    ALLOWED_EMAILS: 'a@example.com, b@example.com',
    ...overrides,
  };
}

const url = (path: string) => `https://finplan.example.com${path}`;

describe('worker', () => {
  it.each(['/', '/index.html', '/assets/x.js', '/api/data'])('denies %s without a token', async (path) => {
    const res = await worker.fetch(new Request(url(path)), fakeEnv(), {} as never);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: 'signed-out' });
  });

  it('denies everything while the Access audience is empty', async () => {
    const env = fakeEnv({ ACCESS_AUD: '' });
    const app = createWorkerApp(env, { load: async () => [signer.jwk] });
    const token = await signer.sign({}, TEAM);
    const res = await app.request(url('/'), { headers: { 'Cf-Access-Jwt-Assertion': token } }, env);
    expect(res.status).toBe(403);
  });

  it.each(['/', '/api/data'])('denies %s to a valid token whose email is not allowed', async (path) => {
    const app = createWorkerApp(fakeEnv(), { load: async () => [signer.jwk] });
    const token = await signer.sign({ email: 'c@example.com' }, TEAM);
    const res = await app.request(url(path), { headers: { 'Cf-Access-Jwt-Assertion': token } });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: 'signed-out' });
  });

  it('denies everything while the allowed emails are empty', async () => {
    const app = createWorkerApp(fakeEnv({ ALLOWED_EMAILS: '' }), { load: async () => [signer.jwk] });
    const token = await signer.sign({}, TEAM);
    const res = await app.request(url('/'), { headers: { 'Cf-Access-Jwt-Assertion': token } });
    expect(res.status).toBe(403);
  });

  it.each(['HEAD', 'OPTIONS'])('denies %s /api/data without a token', async (method) => {
    const res = await worker.fetch(new Request(url('/api/data'), { method }), fakeEnv(), {} as never);
    expect(res.status).toBe(403);
  });

  describe('with a valid token', () => {
    let env: Env;
    let call: (path: string, init?: RequestInit) => Promise<Response>;

    beforeAll(async () => {
      env = fakeEnv();
      const app = createWorkerApp(env, { load: async () => [signer.jwk] });
      const token = await signer.sign({}, TEAM);
      call = async (path, init = {}) =>
        app.fetch(new Request(url(path), { ...init, headers: { 'Cf-Access-Jwt-Assertion': token, ...init.headers } }));
    });

    it('serves the web app from the assets binding', async () => {
      const res = await call('/');
      expect(res.status).toBe(200);
      expect(await res.text()).toBe('<html>');
    });

    it('answers an unknown API path with the API 404, not the web app', async () => {
      const res = await call('/api/nope');
      expect(res.status).toBe(404);
      expect(await res.json()).toMatchObject({ error: 'not-found' });
    });

    it('stores data in R2 and reads it back', async () => {
      const empty = await call('/api/data');
      expect(empty.status).toBe(404);
      expect(await empty.json()).toMatchObject({ error: 'no-data' });

      const put = await call('/api/data', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: exampleData(), baseRevision: null }),
      });
      expect(put.status).toBe(200);
      expect(((await put.json()) as { data: { revision: number } }).data.revision).toBe(1);

      const got = await call('/api/data');
      expect(got.status).toBe(200);
      expect(((await got.json()) as { data: { revision: number } }).data.revision).toBe(1);
    });
  });

  it('rejects a foreign Origin on a valid token', async () => {
    const app = createWorkerApp(fakeEnv(), { load: async () => [signer.jwk] });
    const token = await signer.sign({ email: 'a@example.com' }, TEAM);
    const res = await app.request(url('/api/backups/x/restore'), { method: 'POST', headers: { 'Cf-Access-Jwt-Assertion': token, Origin: 'https://evil.example.org' } });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'forbidden', message: 'Pedido de outra origem.' });
  });

  it('lets a same-origin Origin through to the route', async () => {
    const app = createWorkerApp(fakeEnv(), { load: async () => [signer.jwk] });
    const token = await signer.sign({ email: 'a@example.com' }, TEAM);
    const res = await app.request(url('/api/backups/x/restore'), { method: 'POST', headers: { 'Cf-Access-Jwt-Assertion': token, Origin: 'https://finplan.example.com' } });
    expect(res.status).not.toBe(403);
  });
});
