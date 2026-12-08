import { parseData, type FinplanData } from '../domain/schema';
import { backupName, backupsToDelete, BACKUP_PATTERN, parseBackupName, sortNewestFirst, type BackupInfo } from '../server/backups';
import { ConflictError, NotFoundError, type DataStore } from '../server/store';

const DATA_KEY = 'finplan.json';
const BACKUP_PREFIX = 'backups/';

/** The part of the Workers R2 bucket this store uses; `R2Bucket` fits it. */
export interface R2Like {
  get(key: string): Promise<{ text(): Promise<string>; etag: string } | null>;
  put(
    key: string,
    value: string,
    options?: { onlyIf?: { etagMatches?: string; etagDoesNotMatch?: string }; httpMetadata?: { contentType: string } },
  ): Promise<unknown | null>;
  list(options: { prefix: string; cursor?: string }): Promise<{ objects: { key: string; size: number }[]; truncated: boolean; cursor?: string }>;
  delete(keys: string | string[]): Promise<void>;
}

const JSON_TYPE = { contentType: 'application/json' };

const stamp = (date: Date): string => date.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');

const revisionOf = (text: string): number | null => {
  try {
    const revision = (JSON.parse(text) as { revision?: unknown }).revision;
    return typeof revision === 'number' ? revision : null;
  } catch {
    return null;
  }
};

/** The data file and its backups as objects in an R2 bucket, saved with optimistic concurrency. */
export class R2Store implements DataStore {
  readonly location = 'r2://finplan-data/finplan.json';

  constructor(private readonly bucket: R2Like, private readonly now: () => Date = () => new Date()) {}

  async load(): Promise<FinplanData | null> {
    const object = await this.bucket.get(DATA_KEY);
    return object ? parseData(JSON.parse(await object.text())) : null;
  }

  async save(raw: unknown, baseRevision: number | null): Promise<FinplanData> {
    const incoming = parseData(raw);
    const object = await this.bucket.get(DATA_KEY);
    const text = object ? await object.text() : null;
    const current = text === null ? null : revisionOf(text);
    if (baseRevision !== null && current !== null && current !== baseRevision) {
      throw new ConflictError(current);
    }
    const data: FinplanData = { ...incoming, revision: (current ?? 0) + 1, updatedAt: this.now().toISOString() };

    const written = await this.bucket.put(DATA_KEY, JSON.stringify(data, null, 2), {
      onlyIf: object ? { etagMatches: object.etag } : { etagDoesNotMatch: '*' },
      httpMetadata: JSON_TYPE,
    });
    if (written === null) {
      const latest = await this.bucket.get(DATA_KEY);
      throw new ConflictError((latest ? revisionOf(await latest.text()) : null) ?? 0);
    }
    try {
      if (text !== null) {
        await this.bucket.put(`${BACKUP_PREFIX}${backupName(stamp(this.now()), current ?? 0)}`, text, { httpMetadata: JSON_TYPE });
      }
      await this.prune();
    } catch {
      console.error('Backup or prune failed after a successful save.');
    }
    return data;
  }

  async listBackups(): Promise<BackupInfo[]> {
    const backups: BackupInfo[] = [];
    let cursor: string | undefined;
    do {
      const page = await this.bucket.list({ prefix: BACKUP_PREFIX, cursor });
      for (const { key, size } of page.objects) {
        const name = key.slice(BACKUP_PREFIX.length);
        const parsed = parseBackupName(name);
        if (parsed) backups.push({ name, ...parsed, size });
      }
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    return sortNewestFirst(backups);
  }

  /** Puts a backup back as the data file. The version it replaces becomes a backup itself. */
  async restore(name: string): Promise<FinplanData> {
    const object = BACKUP_PATTERN.test(name) ? await this.bucket.get(`${BACKUP_PREFIX}${name}`) : null;
    if (!object) throw new NotFoundError(`No backup named "${name}"`);
    return this.save(JSON.parse(await object.text()), null);
  }

  private async prune(): Promise<void> {
    const doomed = backupsToDelete((await this.listBackups()).map((backup) => backup.name), this.now());
    if (doomed.length > 0) await this.bucket.delete(doomed.map((name) => `${BACKUP_PREFIX}${name}`));
  }
}
