import { closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { parseData, type FinplanData } from '../domain/schema';

export const DATA_FILE = 'finplan.json';
const BACKUP_DIR = 'backups';
const BACKUP_PATTERN = /^finplan-(\d{8})-(\d{6})-r(\d+)\.json$/;
const KEEP_NEWEST = 20;
const KEEP_DAILY_DAYS = 90;

export class ConflictError extends Error {
  constructor(public readonly currentRevision: number) {
    super('The data file changed since it was loaded');
    this.name = 'ConflictError';
  }
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

export interface BackupInfo {
  name: string;
  /** ISO date taken from the file name: when the replaced version was put aside. */
  savedAt: string;
  revision: number;
  size: number;
}

const stamp = (date: Date): string => {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
};

/** One JSON file in a folder, replaced atomically, with the replaced versions kept as backups. */
export class Storage {
  constructor(public readonly dir: string, private readonly now: () => Date = () => new Date()) {}

  get file(): string {
    return join(this.dir, DATA_FILE);
  }

  private get backupDir(): string {
    return join(this.dir, BACKUP_DIR);
  }

  /** Returns null when there is no data file yet. Throws InvalidDataError when the file is not valid. */
  load(): FinplanData | null {
    if (!existsSync(this.file)) return null;
    return parseData(JSON.parse(readFileSync(this.file, 'utf8')));
  }

  /** The revision on disk, or null when there is no file or it cannot be read as data. */
  private currentRevision(): number | null {
    if (!existsSync(this.file)) return null;
    try {
      const revision = (JSON.parse(readFileSync(this.file, 'utf8')) as { revision?: unknown }).revision;
      return typeof revision === 'number' ? revision : null;
    } catch {
      return null;
    }
  }

  /**
   * Validates and writes the data. baseRevision is the revision the caller started from:
   * when the file moved on since then the save is refused, so a stale tab cannot erase newer work.
   * Pass null to replace whatever is there (import, restore).
   */
  save(raw: unknown, baseRevision: number | null): FinplanData {
    const incoming = parseData(raw);
    const current = this.currentRevision();
    if (baseRevision !== null && current !== null && current !== baseRevision) {
      throw new ConflictError(current);
    }
    const data: FinplanData = { ...incoming, revision: (current ?? 0) + 1, updatedAt: this.now().toISOString() };

    mkdirSync(this.dir, { recursive: true });
    if (existsSync(this.file)) {
      mkdirSync(this.backupDir, { recursive: true });
      copyFileSync(this.file, join(this.backupDir, `finplan-${stamp(this.now())}-r${current ?? 0}.json`));
      this.pruneBackups();
    }
    const temporary = `${this.file}.${process.pid}.tmp`;
    const handle = openSync(temporary, 'w');
    try {
      writeSync(handle, JSON.stringify(data, null, 2));
      fsyncSync(handle);
    } finally {
      closeSync(handle);
    }
    renameSync(temporary, this.file);
    return data;
  }

  listBackups(): BackupInfo[] {
    if (!existsSync(this.backupDir)) return [];
    const backups: BackupInfo[] = [];
    for (const name of readdirSync(this.backupDir)) {
      const match = BACKUP_PATTERN.exec(name);
      if (!match) continue;
      const [, day, time, revision] = match as unknown as [string, string, string, string];
      backups.push({
        name,
        savedAt: `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}T${time.slice(0, 2)}:${time.slice(2, 4)}:${time.slice(4, 6)}`,
        revision: Number(revision),
        size: statSync(join(this.backupDir, name)).size,
      });
    }
    return backups.sort((a, b) => (a.name < b.name ? 1 : -1));
  }

  /** Puts a backup back as the data file. The version it replaces becomes a backup itself. */
  restore(name: string): FinplanData {
    if (!BACKUP_PATTERN.test(name) || !existsSync(join(this.backupDir, name))) {
      throw new NotFoundError(`No backup named "${name}"`);
    }
    return this.save(JSON.parse(readFileSync(join(this.backupDir, name), 'utf8')), null);
  }

  /** Keeps the newest backups, plus the last one of each day for a while. */
  private pruneBackups(): void {
    const backups = this.listBackups();
    const oldest = new Date(this.now().getTime() - KEEP_DAILY_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const daysKept = new Set<string>();
    backups.forEach((backup, index) => {
      const day = backup.savedAt.slice(0, 10);
      const lastOfDay = !daysKept.has(day);
      daysKept.add(day);
      if (index < KEEP_NEWEST || (lastOfDay && day >= oldest)) return;
      unlinkSync(join(this.backupDir, backup.name));
    });
  }
}
