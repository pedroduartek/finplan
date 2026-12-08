import type { FinplanData } from '../domain/schema';
import type { BackupInfo } from './backups';

export type { BackupInfo };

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

export class MirrorError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MirrorError';
  }
}

export interface MirrorStatus {
  /** The second folder every save is copied to, or null when there is none. */
  dir: string | null;
  /** When the copy there was last written. */
  copiedAt: string | null;
  /** Why the last copy failed. Saving the data itself never depends on the copy. */
  error: string | null;
}

export interface MirrorControl {
  status(): MirrorStatus;
  set(dir: string | null): MirrorStatus;
}

export interface DataStore {
  readonly location: string;
  load(): Promise<FinplanData | null>;
  save(raw: unknown, baseRevision: number | null): Promise<FinplanData>;
  listBackups(): Promise<BackupInfo[]>;
  restore(name: string): Promise<FinplanData>;
  mirror?: MirrorControl;
}
