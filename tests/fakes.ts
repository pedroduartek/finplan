import type { R2Like } from '../src/worker/r2-store';

interface Stored { text: string; etag: string; size: number }

/** In-memory bucket with etags, preconditions and paged listing (2 per page). */
export class FakeBucket implements R2Like {
  readonly objects = new Map<string, Stored>();
  /** Runs right before every put: lets a test change the bucket between a get and a put. */
  beforePut: ((key: string) => void) | null = null;
  puts: string[] = [];
  private counter = 0;

  async get(key: string) {
    const found = this.objects.get(key);
    if (!found) return null;
    return { etag: found.etag, text: async () => found.text };
  }

  async put(key: string, value: string, options?: { onlyIf?: { etagMatches?: string; etagDoesNotMatch?: string } }) {
    this.beforePut?.(key);
    const current = this.objects.get(key);
    const onlyIf = options?.onlyIf;
    if (onlyIf?.etagMatches !== undefined && current?.etag !== onlyIf.etagMatches) return null;
    if (onlyIf?.etagDoesNotMatch !== undefined && current && (onlyIf.etagDoesNotMatch === '*' || current.etag === onlyIf.etagDoesNotMatch)) return null;
    const stored = { text: value, etag: `etag-${++this.counter}`, size: value.length };
    this.objects.set(key, stored);
    this.puts.push(key);
    return { etag: stored.etag };
  }

  async list(options: { prefix: string; cursor?: string }) {
    const keys = [...this.objects.keys()].filter((key) => key.startsWith(options.prefix)).sort();
    const start = options.cursor ? Number(options.cursor) : 0;
    const page = keys.slice(start, start + 2);
    const truncated = start + 2 < keys.length;
    return {
      objects: page.map((key) => ({ key, size: this.objects.get(key)!.size })),
      truncated,
      cursor: truncated ? String(start + 2) : undefined,
    };
  }

  async delete(keys: string | string[]) {
    for (const key of Array.isArray(keys) ? keys : [keys]) this.objects.delete(key);
  }
}
