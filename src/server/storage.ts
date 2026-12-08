import { closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { parseData, type FinplanData } from '../domain/schema';
import { backupName, backupsToDelete, BACKUP_PATTERN, parseBackupName, sortNewestFirst, type BackupInfo } from './backups';
import { ConflictError, MirrorError, NotFoundError, type DataStore, type MirrorControl, type MirrorStatus } from './store';

export const DATA_FILE = 'finplan.json';
const CONFIG_FILE = 'config.json';
const BACKUP_DIR = 'backups';

export { ConflictError, MirrorError, NotFoundError };
export type { BackupInfo, DataStore, MirrorControl, MirrorStatus };

const stamp = (date: Date): string => {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
};

/** One JSON file in a folder, replaced atomically, with the replaced versions kept as backups. */
export class Storage {
  private mirrorError: string | null = null;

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
      copyFileSync(this.file, join(this.backupDir, backupName(stamp(this.now()), current ?? 0)));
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
    this.copyToMirror();
    return data;
  }

  /** Settings of this computer only: they are not part of the data file and do not travel with it. */
  private config(): { mirrorDir?: string } {
    try {
      const raw = JSON.parse(readFileSync(join(this.dir, CONFIG_FILE), 'utf8')) as { mirrorDir?: unknown };
      return typeof raw.mirrorDir === 'string' && raw.mirrorDir ? { mirrorDir: raw.mirrorDir } : {};
    } catch {
      return {};
    }
  }

  mirror(): MirrorStatus {
    const dir = this.config().mirrorDir ?? null;
    const copy = dir ? join(dir, DATA_FILE) : null;
    return {
      dir,
      copiedAt: copy && existsSync(copy) && statSync(copy).isFile() ? statSync(copy).mtime.toISOString() : null,
      error: dir ? this.mirrorError : null,
    };
  }

  /** Sets or clears the folder that receives a copy of every save, and copies the current data there. */
  setMirror(dir: string | null): MirrorStatus {
    this.mirrorError = null;
    mkdirSync(this.dir, { recursive: true });
    if (dir === null || dir.trim() === '') {
      writeFileSync(join(this.dir, CONFIG_FILE), JSON.stringify({}, null, 2));
      return this.mirror();
    }
    if (!isAbsolute(dir.trim())) throw new MirrorError('The folder must be a full path');
    const target = resolve(dir.trim());
    const inside = relative(resolve(this.dir), target);
    if (inside === '' || (!inside.startsWith('..') && !isAbsolute(inside))) {
      throw new MirrorError('The folder must be outside the data folder');
    }
    try {
      mkdirSync(target, { recursive: true });
      const probe = join(target, `.finplan-${process.pid}.tmp`);
      writeFileSync(probe, '');
      unlinkSync(probe);
    } catch {
      throw new MirrorError('The folder cannot be created or written to');
    }
    writeFileSync(join(this.dir, CONFIG_FILE), JSON.stringify({ mirrorDir: target }, null, 2));
    this.copyToMirror();
    return this.mirror();
  }

  /** Copies the data file to the mirror folder: the current version, and one that stays per month. */
  private copyToMirror(): void {
    const dir = this.config().mirrorDir;
    if (!dir || !existsSync(this.file)) return;
    try {
      mkdirSync(dir, { recursive: true });
      copyFileSync(this.file, join(dir, DATA_FILE));
      copyFileSync(this.file, join(dir, `finplan-${stamp(this.now()).slice(0, 6)}.json`));
      this.mirrorError = null;
    } catch (error) {
      this.mirrorError = error instanceof Error ? error.message : String(error);
    }
  }

  listBackups(): BackupInfo[] {
    if (!existsSync(this.backupDir)) return [];
    const backups: BackupInfo[] = [];
    for (const name of readdirSync(this.backupDir)) {
      const parsed = parseBackupName(name);
      if (!parsed) continue;
      backups.push({ name, ...parsed, size: statSync(join(this.backupDir, name)).size });
    }
    return sortNewestFirst(backups);
  }

  /** Puts a backup back as the data file. The version it replaces becomes a backup itself. */
  restore(name: string): FinplanData {
    if (!BACKUP_PATTERN.test(name) || !existsSync(join(this.backupDir, name))) {
      throw new NotFoundError(`No backup named "${name}"`);
    }
    return this.save(JSON.parse(readFileSync(join(this.backupDir, name), 'utf8')), null);
  }

  private pruneBackups(): void {
    for (const name of backupsToDelete(this.listBackups().map((backup) => backup.name), this.now())) {
      unlinkSync(join(this.backupDir, name));
    }
  }

  /** The same storage behind the async interface the API uses. */
  asDataStore(): DataStore {
    const mirror: MirrorControl = { status: () => this.mirror(), set: (dir) => this.setMirror(dir) };
    return {
      location: this.file,
      load: async () => this.load(),
      save: async (raw, baseRevision) => this.save(raw, baseRevision),
      listBackups: async () => this.listBackups(),
      restore: async (name) => this.restore(name),
      mirror,
    };
  }
}
