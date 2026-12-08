import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '../src/web/api';

const stub = (impl: () => Promise<unknown>) => vi.stubGlobal('fetch', vi.fn(impl));
const fail = async (call: Promise<unknown>): Promise<ApiError> => {
  const error = await call.then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(ApiError);
  return error as ApiError;
};

afterEach(() => vi.unstubAllGlobals());

describe('api request classification', () => {
  it('reports a network failure as offline', async () => {
    stub(() => Promise.reject(new TypeError('failed')));
    const error = await fail(api.backups());
    expect([error.status, error.code, error.message]).toEqual([0, 'offline', 'Sem ligação ao servidor.']);
  });

  it('reports an opaque redirect as signed out', async () => {
    stub(async () => ({ type: 'opaqueredirect', status: 0, ok: false }));
    const error = await fail(api.backups());
    expect([error.status, error.code]).toEqual([401, 'signed-out']);
    expect(error.message).toBe('Sessão terminada. Recarregue a página para entrar de novo.');
  });

  it('reports a 403 signed-out body as signed out', async () => {
    stub(async () => new Response(JSON.stringify({ error: 'signed-out' }), { status: 403, headers: { 'content-type': 'application/json' } }));
    expect((await fail(api.backups())).code).toBe('signed-out');
  });

  it('reports an HTML page on a 200 as signed out', async () => {
    stub(async () => new Response('<html>login</html>', { status: 200, headers: { 'content-type': 'text/html' } }));
    expect((await fail(api.backups())).code).toBe('signed-out');
  });

  it('keeps a 409 conflict with its body', async () => {
    stub(async () => new Response(JSON.stringify({ error: 'conflict', message: 'x', revision: 4 }), { status: 409, headers: { 'content-type': 'application/json' } }));
    const error = await fail(api.backups());
    expect([error.status, error.code, error.body.revision]).toEqual([409, 'conflict', 4]);
  });

  it('passes a JSON success through and asks for manual redirects', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ backups: [] }), { status: 200, headers: { 'content-type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(api.backups()).resolves.toEqual([]);
    expect(fetchMock.mock.calls[0]).toEqual(['/api/backups', expect.objectContaining({ redirect: 'manual', credentials: 'same-origin' })]);
  });

  it('reports a 403 with an HTML body as signed out', async () => {
    stub(async () => new Response('<html>login</html>', { status: 403, headers: { 'content-type': 'text/html' } }));
    expect((await fail(api.backups())).code).toBe('signed-out');
  });

  it('keeps a 403 with a JSON body as its own error', async () => {
    stub(async () => new Response(JSON.stringify({ error: 'forbidden', message: 'Nope' }), { status: 403, headers: { 'content-type': 'application/json' } }));
    const error = await fail(api.backups());
    expect([error.status, error.code]).toEqual([403, 'forbidden']);
  });
});
