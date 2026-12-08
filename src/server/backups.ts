export const BACKUP_PATTERN = /^finplan-(\d{8})-(\d{6})-r(\d+)\.json$/;
const KEEP_NEWEST = 20;
const KEEP_DAILY_DAYS = 90;

export interface BackupInfo {
  name: string;
  /** ISO date taken from the file name: when the replaced version was put aside. */
  savedAt: string;
  revision: number;
  size: number;
}

export function backupName(stamp: string, revision: number): string {
  return `finplan-${stamp}-r${revision}.json`;
}

export function parseBackupName(name: string): { savedAt: string; revision: number } | null {
  const match = BACKUP_PATTERN.exec(name);
  if (!match) return null;
  const [, day, time, revision] = match as unknown as [string, string, string, string];
  return {
    savedAt: `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6, 8)}T${time.slice(0, 2)}:${time.slice(2, 4)}:${time.slice(4, 6)}`,
    revision: Number(revision),
  };
}

export function sortNewestFirst<T extends { name: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => (a.name < b.name ? 1 : -1));
}

/** Keeps the newest backups, plus the last one of each day for a while. Returns the names to delete. */
export function backupsToDelete(namesNewestFirst: string[], now: Date): string[] {
  const oldest = new Date(now.getTime() - KEEP_DAILY_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const daysKept = new Set<string>();
  const doomed: string[] = [];
  namesNewestFirst.forEach((name, index) => {
    const parsed = parseBackupName(name);
    if (!parsed) return;
    const day = parsed.savedAt.slice(0, 10);
    const lastOfDay = !daysKept.has(day);
    daysKept.add(day);
    if (index < KEEP_NEWEST || (lastOfDay && day >= oldest)) return;
    doomed.push(name);
  });
  return doomed;
}
