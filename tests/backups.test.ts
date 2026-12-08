import { describe, expect, it } from 'vitest';
import { backupName, backupsToDelete, parseBackupName, sortNewestFirst } from '../src/server/backups';

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const day = (date: Date) => `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}`;

describe('backup names', () => {
  it('builds and parses a name', () => {
    expect(backupName('20261127-100000', 3)).toBe('finplan-20261127-100000-r3.json');
    expect(parseBackupName('finplan-20261127-100000-r3.json')).toEqual({ savedAt: '2026-11-27T10:00:00', revision: 3 });
    expect(parseBackupName('x.json')).toBeNull();
  });

  it('sorts newest first', () => {
    const sorted = sortNewestFirst([{ name: 'a' }, { name: 'c' }, { name: 'b' }]);
    expect(sorted.map((item) => item.name)).toEqual(['c', 'b', 'a']);
  });
});

describe('backupsToDelete', () => {
  const now = new Date('2026-11-27T12:00:00Z');

  it('keeps the 20 newest of one day', () => {
    const names = Array.from({ length: 25 }, (_, i) => backupName(`20261127-1${pad(i, 5)}`, 25 - i));
    const sorted = sortNewestFirst(names.map((name) => ({ name }))).map((item) => item.name);
    expect(backupsToDelete(sorted, now)).toEqual(sorted.slice(20));
  });

  it('keeps the last of each day within 90 days and drops older days', () => {
    const names: string[] = [];
    for (let back = 1; back <= 120; back += 1) {
      names.push(backupName(`${day(new Date(now.getTime() - back * 86400000))}-090000`, 300 - back));
    }
    for (let i = 0; i < 25; i += 1) names.push(backupName(`20261127-1${pad(i, 5)}`, 200 + i));
    const sorted = sortNewestFirst(names.map((name) => ({ name }))).map((item) => item.name);
    const doomed = new Set(backupsToDelete(sorted, now));
    const kept = sorted.filter((name) => !doomed.has(name));
    expect(sorted.slice(0, 20).every((name) => kept.includes(name))).toBe(true);
    expect(kept.some((name) => name.includes(`finplan-${day(new Date(now.getTime() - 89 * 86400000))}`))).toBe(true);
    expect(kept.some((name) => name.includes(`finplan-${day(new Date(now.getTime() - 110 * 86400000))}`))).toBe(false);
    expect(doomed.size).toBe(5 + 30);
  });
});
