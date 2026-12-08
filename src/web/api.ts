import type { FinplanData } from '../domain/schema';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly problems: string[] = [],
    public readonly body: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface DataResponse {
  data: FinplanData;
  file: string;
}

export interface BackupInfo {
  name: string;
  savedAt: string;
  revision: number;
  size: number;
}

export interface MirrorStatus {
  supported: boolean;
  dir: string | null;
  copiedAt: string | null;
  error: string | null;
}

const signedOut = () => new ApiError(401, 'signed-out', 'Sessão terminada. Recarregue a página para entrar de novo.');

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, { ...init, headers: { 'content-type': 'application/json' }, credentials: 'same-origin', redirect: 'manual' });
  } catch {
    throw new ApiError(0, 'offline', 'Sem ligação ao servidor.');
  }
  if (response.type === 'opaqueredirect') throw signedOut();
  let parsed = true;
  const body = (await response.json().catch(() => { parsed = false; return {}; })) as Record<string, unknown>;
  // A success without JSON is a login page served in place of the API.
  if (response.ok && !parsed) throw signedOut();
  if ((response.status === 401 || response.status === 403) && (!parsed || body.error === 'signed-out')) throw signedOut();
  if (!response.ok) {
    throw new ApiError(
      response.status,
      typeof body.error === 'string' ? body.error : 'unknown',
      typeof body.message === 'string' ? body.message : `Erro ${response.status}`,
      Array.isArray(body.problems) ? (body.problems as string[]) : [],
      body,
    );
  }
  return body as T;
}

export const api = {
  /** Null data means the server has no data file yet. */
  async load(): Promise<{ data: FinplanData | null; file: string }> {
    try {
      return await request<DataResponse>('/api/data');
    } catch (error) {
      if (error instanceof ApiError && error.code === 'no-data') {
        return { data: null, file: typeof error.body.file === 'string' ? error.body.file : '' };
      }
      throw error;
    }
  },
  save: (data: unknown, baseRevision: number | null) =>
    request<DataResponse>('/api/data', { method: 'PUT', body: JSON.stringify({ data, baseRevision }) }),
  backups: () => request<{ backups: BackupInfo[] }>('/api/backups').then((body) => body.backups),
  mirror: () => request<MirrorStatus>('/api/mirror'),
  setMirror: (dir: string | null) => request<MirrorStatus>('/api/mirror', { method: 'PUT', body: JSON.stringify({ dir }) }),
  restore: (name: string) => request<DataResponse>(`/api/backups/${encodeURIComponent(name)}/restore`, { method: 'POST' }),
};
