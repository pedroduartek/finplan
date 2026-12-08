import { beforeEach, describe, expect, it } from 'vitest';
import { exampleData } from '../src/domain/example';
import { InvalidDataError } from '../src/domain/schema';
import { ConflictError, NotFoundError } from '../src/server/store';
import { R2Store } from '../src/worker/r2-store';
import { FakeBucket } from './fakes';

let bucket: FakeBucket;
let clock: Date;
const store = () => new R2Store(bucket, () => clock);
const tick = (seconds = 1) => { clock = new Date(clock.getTime() + seconds * 1000); };
const backupKeys = () => [...bucket.objects.keys()].filter((key) => key.startsWith('backups/'));

beforeEach(() => {
  bucket = new FakeBucket();
  clock = new Date(Date.UTC(2026, 10, 27, 10, 0, 0));
});

describe('R2Store', () => {
  it('loads null when empty', async () => {
    expect(await store().load()).toBeNull();
  });

  it('numbers the first save revision 1 and loads it back', async () => {
    const saved = await store().save(exampleData(), null);
    expect(saved.revision).toBe(1);
    expect(saved.updatedAt).toBe(clock.toISOString());
    expect((await store().load())?.revision).toBe(1);
  });

  it('refuses a stale base revision without writing', async () => {
    await store().save(exampleData(), null);
    tick();
    await store().save(exampleData(), 1);
    const before = bucket.puts.length;
    await expect(store().save(exampleData(), 1)).rejects.toMatchObject({ name: 'ConflictError', currentRevision: 2 });
    expect(bucket.puts.length).toBe(before);
  });

  it('turns a lost precondition race into a conflict', async () => {
    await store().save(exampleData(), null);
    tick();
    bucket.beforePut = (key) => {
      if (key !== 'finplan.json') return;
      bucket.beforePut = null;
      const other = JSON.parse(bucket.objects.get('finplan.json')!.text);
      void bucket.put('finplan.json', JSON.stringify({ ...other, revision: 7 }));
    };
    const error = await store().save(exampleData(), 1).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).currentRevision).toBe(7);
    expect(JSON.parse(bucket.objects.get('finplan.json')!.text).revision).toBe(7);
    expect(backupKeys()).toEqual([]);
  });

  it('turns a race on the first save into a conflict and keeps the other writer', async () => {
    bucket.beforePut = (key) => {
      if (key !== 'finplan.json') return;
      bucket.beforePut = null;
      void bucket.put('finplan.json', JSON.stringify({ ...exampleData(), revision: 4 }));
    };
    const error = await store().save(exampleData(), null).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).currentRevision).toBe(4);
    expect(JSON.parse(bucket.objects.get('finplan.json')!.text).revision).toBe(4);
  });

  it('puts the replaced version in backups with a UTC stamp and the current revision', async () => {
    await store().save(exampleData(), null);
    await store().save(exampleData(), 1);
    expect(backupKeys()).toEqual(['backups/finplan-20261127-100000-r1.json']);
  });

  it('keeps 20 backups after 25 saves', async () => {
    await store().save(exampleData(), null);
    for (let i = 1; i < 25; i += 1) {
      tick();
      await store().save(exampleData(), i);
    }
    expect(backupKeys()).toHaveLength(20);
    expect((await store().listBackups())).toHaveLength(20);
  });

  it('lists backups newest first with sizes', async () => {
    await store().save(exampleData(), null);
    tick();
    await store().save(exampleData(), 1);
    tick();
    await store().save(exampleData(), 2);
    tick();
    await store().save(exampleData(), 3);
    const list = await store().listBackups();
    expect(list.map((b) => b.revision)).toEqual([3, 2, 1]);
    expect(list[0]!.size).toBeGreaterThan(0);
  });

  it('restores a backup and keeps the replaced version as a backup', async () => {
    await store().save(exampleData(), null);
    tick();
    const changed = exampleData();
    await store().save({ ...changed, settings: { ...changed.settings, inflation: 0.05 } }, 1);
    tick();
    const restored = await store().restore('finplan-20261127-100001-r1.json');
    expect(restored.revision).toBe(3);
    expect(restored.settings.inflation).toBe(exampleData().settings.inflation);
    expect((await store().load())?.settings.inflation).toBe(exampleData().settings.inflation);
    expect(backupKeys()).toContain('backups/finplan-20261127-100002-r2.json');
  });

  it('does not restore a path or a missing backup', async () => {
    await expect(store().restore('../x')).rejects.toBeInstanceOf(NotFoundError);
    await expect(store().restore('finplan-20261127-100001-r1.json')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('rejects invalid data and writes nothing', async () => {
    await expect(store().save({ nope: true }, null)).rejects.toBeInstanceOf(InvalidDataError);
    expect(bucket.objects.size).toBe(0);
  });

  it('still returns the saved data when the backup write fails', async () => {
    await store().save(exampleData(), null);
    tick();
    const real = bucket.put.bind(bucket);
    bucket.put = async (key, value, options) => {
      if (key.startsWith('backups/')) throw new Error('boom');
      return real(key, value, options);
    };
    const saved = await store().save(exampleData(), 1);
    expect(saved.revision).toBe(2);
    expect(JSON.parse(bucket.objects.get('finplan.json')!.text).revision).toBe(2);
  });

  it('still returns the saved data when pruning fails', async () => {
    await store().save(exampleData(), null);
    tick();
    bucket.delete = async () => { throw new Error('boom'); };
    bucket.list = async () => { throw new Error('boom'); };
    expect((await store().save(exampleData(), 1)).revision).toBe(2);
  });
});
