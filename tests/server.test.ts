import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { exampleData } from '../src/domain/example';
import { InvalidDataError } from '../src/domain/schema';
import { createApi } from '../src/server/app';
import { ConflictError, MirrorError, Storage } from '../src/server/storage';

let dir: string;
let clock: Date;
const tick = (seconds = 1) => { clock = new Date(clock.getTime() + seconds * 1000); };
const storage = () => new Storage(dir, () => clock);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'finplan-test-'));
  clock = new Date(2026, 10, 27, 10, 0, 0);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('Storage', () => {
  it('has no data before the first save', () => {
    expect(storage().load()).toBeNull();
    expect(storage().listBackups()).toEqual([]);
  });

  it('saves, numbers the revision and loads the same data back', () => {
    const saved = storage().save(exampleData(), null);
    expect(saved.revision).toBe(1);
    expect(saved.updatedAt).toBe(clock.toISOString());
    expect(storage().load()).toEqual(saved);
    expect(readdirSync(dir)).toEqual(['finplan.json']);
  });

  it('refuses invalid data and leaves the file as it was', () => {
    const saved = storage().save(exampleData(), null);
    expect(() => storage().save({ ...exampleData(), categories: [] }, saved.revision)).toThrow(InvalidDataError);
    expect(storage().load()).toEqual(saved);
  });

  it('refuses a save that started from an older revision', () => {
    const first = storage().save(exampleData(), null);
    tick();
    const second = storage().save(first, first.revision);
    expect(second.revision).toBe(2);
    expect(() => storage().save(first, first.revision)).toThrow(ConflictError);
    expect(storage().load()!.revision).toBe(2);
  });

  it('keeps each replaced version as a backup and can restore it', () => {
    const first = storage().save(exampleData(), null);
    tick();
    const changed = { ...first, settings: { horizon: '2050-12' } };
    storage().save(changed, first.revision);
    const backups = storage().listBackups();
    expect(backups).toHaveLength(1);
    expect(backups[0]!.revision).toBe(1);
    tick();
    const restored = storage().restore(backups[0]!.name);
    expect(restored.settings.horizon).toBe('2041-12');
    expect(restored.revision).toBe(3);
    expect(storage().listBackups()).toHaveLength(2);
  });

  it('does not read a backup outside its folder', () => {
    storage().save(exampleData(), null);
    expect(() => storage().restore('../finplan.json')).toThrow(/No backup/);
    expect(() => storage().restore('finplan-20260101-000000-r1.json')).toThrow(/No backup/);
  });

  it('replaces a damaged file on import, keeping the damaged one as a backup', () => {
    writeFileSync(join(dir, 'finplan.json'), '{ not json');
    expect(() => storage().load()).toThrow();
    const saved = storage().save(exampleData(), null);
    expect(saved.revision).toBe(1);
    expect(readFileSync(join(dir, 'backups', storage().listBackups()[0]!.name), 'utf8')).toBe('{ not json');
  });

  it('keeps the newest backups and one per day of the older ones', () => {
    let data = storage().save(exampleData(), null);
    for (let day = 0; day < 3; day++) {
      for (let save = 0; save < 15; save++) {
        tick(60);
        data = storage().save(data, data.revision);
      }
      tick(24 * 60 * 60);
    }
    const backups = storage().listBackups();
    const days = new Set(backups.map((b) => b.savedAt.slice(0, 10)));
    expect(days.size).toBe(3);
    expect(backups.length).toBeLessThanOrEqual(22);
    expect(backups.length).toBeGreaterThanOrEqual(20);
    expect(existsSync(join(dir, 'finplan.json'))).toBe(true);
  });
});

describe('mirror folder', () => {
  let mirror: string;
  beforeEach(() => { mirror = mkdtempSync(join(tmpdir(), 'finplan-mirror-')); });
  afterEach(() => rmSync(mirror, { recursive: true, force: true }));

  it('has none until one is set, and remembers it', () => {
    expect(storage().mirror()).toEqual({ dir: null, copiedAt: null, error: null });
    expect(storage().setMirror(mirror).dir).toBe(mirror);
    expect(storage().mirror().dir).toBe(mirror);
    expect(storage().setMirror(null).dir).toBeNull();
  });

  it('copies the data when it is set and on every save, with a copy that stays per month', () => {
    storage().save(exampleData(), null);
    expect(storage().setMirror(mirror).copiedAt).not.toBeNull();
    storage().save(exampleData(), 1);
    const copy = JSON.parse(readFileSync(join(mirror, 'finplan.json'), 'utf8')) as { revision: number };
    expect(copy.revision).toBe(2);
    expect(readdirSync(mirror).sort()).toEqual(['finplan-202611.json', 'finplan.json']);
  });

  it('refuses a relative path and a folder inside the data folder', () => {
    expect(() => storage().setMirror('copies')).toThrow(MirrorError);
    expect(() => storage().setMirror(dir)).toThrow(MirrorError);
    expect(() => storage().setMirror(join(dir, 'backups'))).toThrow(MirrorError);
    expect(storage().mirror().dir).toBeNull();
  });

  it('still saves when the copy fails, and reports why', () => {
    const store = storage();
    store.save(exampleData(), null);
    store.setMirror(mirror);
    rmSync(mirror, { recursive: true, force: true });
    writeFileSync(mirror, 'a file where the folder was');
    expect(store.save(exampleData(), 1).revision).toBe(2);
    expect(store.mirror().error).not.toBeNull();
  });

  it('is not part of the data file', () => {
    storage().setMirror(mirror);
    storage().save(exampleData(), null);
    expect(readFileSync(join(dir, 'finplan.json'), 'utf8')).not.toContain('mirror');
  });
});

describe('API', () => {
  const call = (path: string, init: RequestInit = {}, headers: Record<string, string> = {}) =>
    createApi(storage().asDataStore()).request(`http://127.0.0.1:4780${path}`, { ...init, headers: { host: '127.0.0.1:4780', 'content-type': 'application/json', ...headers } });
  const put = (data: unknown, baseRevision: number | null) =>
    call('/api/data', { method: 'PUT', body: JSON.stringify({ data, baseRevision }) });

  it('answers 404 until there is data, then returns it', async () => {
    expect((await call('/api/data')).status).toBe(404);
    const saved = await put(exampleData(), null);
    expect(saved.status).toBe(200);
    const body = (await (await call('/api/data')).json()) as { data: { revision: number }; file: string };
    expect(body.data.revision).toBe(1);
    expect(body.file).toContain('finplan.json');
  });

  it('explains why data is invalid', async () => {
    const response = await put({ ...exampleData(), assets: [] }, null);
    expect(response.status).toBe(422);
    const body = (await response.json()) as { error: string; problems: string[] };
    expect(body.error).toBe('invalid-data');
    expect(body.problems.join()).toMatch(/cash asset/);
  });

  it('answers 409 to a stale save and 400 to broken JSON', async () => {
    await put(exampleData(), null);
    await put(exampleData(), 1);
    expect((await put(exampleData(), 1)).status).toBe(409);
    expect((await call('/api/data', { method: 'PUT', body: '{' })).status).toBe(400);
  });

  it('lists and restores backups', async () => {
    await put(exampleData(), null);
    tick();
    await put(exampleData(), 1);
    const { backups } = (await (await call('/api/backups')).json()) as { backups: { name: string }[] };
    expect(backups).toHaveLength(1);
    expect((await call(`/api/backups/${backups[0]!.name}/restore`, { method: 'POST' })).status).toBe(200);
    expect((await call('/api/backups/nothing.json/restore', { method: 'POST' })).status).toBe(404);
  });

  it('refuses requests that do not come from this computer', async () => {
    expect((await call('/api/data', {}, { host: 'evil.example' })).status).toBe(403);
    expect((await call('/api/data', {}, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await call('/api/data', {}, { origin: 'http://localhost:4781' })).status).toBe(404);
  });

  it('reads and sets the mirror folder', async () => {
    expect(await (await call('/api/mirror')).json()).toEqual({ supported: true, dir: null, copiedAt: null, error: null });
    const refused = await call('/api/mirror', { method: 'PUT', body: JSON.stringify({ dir: 'copies' }) });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: string }).error).toBe('invalid-mirror');
    expect((await call('/api/mirror', { method: 'PUT', body: JSON.stringify({ dir: null }) })).status).toBe(200);
  });

  it('reports the mirror as unsupported when the store has none', async () => {
    const { mirror: _mirror, ...bare } = storage().asDataStore();
    const api = createApi(bare);
    const headers = { host: '127.0.0.1:4780', 'content-type': 'application/json' };
    const get = await api.request('http://127.0.0.1:4780/api/mirror', { headers });
    expect(await get.json()).toEqual({ supported: false, dir: null, copiedAt: null, error: null });
    const put = await api.request('http://127.0.0.1:4780/api/mirror', { method: 'PUT', headers, body: JSON.stringify({ dir: null }) });
    expect(put.status).toBe(404);
    expect(((await put.json()) as { error: string }).error).toBe('not-found');
  });

  it('answers 404 to unknown endpoints', async () => {
    expect((await call('/api/nothing')).status).toBe(404);
  });
});
