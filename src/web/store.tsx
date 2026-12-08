import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { project, type MonthResult } from '../domain/engine';
import { InvalidDataError, parseData, type FinplanData } from '../domain/schema';
import { api, ApiError } from './api';

export interface Notice {
  kind: 'success' | 'error';
  text: string;
  details?: string[];
  reload?: boolean;
}

interface StoreState {
  status: 'loading' | 'empty' | 'ready' | 'failed';
  data: FinplanData | null;
  file: string;
  failure?: Notice;
}

export interface Store extends StoreState {
  saving: boolean;
  notice: Notice | null;
  dismissNotice: () => void;
  reload: () => Promise<void>;
  /** Replaces everything with another data file (first run, import). */
  replaceAll: (raw: unknown, message: string) => Promise<boolean>;
  /** Adopts data the server already saved (a restored backup). */
  adopt: (data: FinplanData, message: string) => void;
}

export interface ReadyStore extends Store {
  data: FinplanData;
  /** Applies a change and saves it. Returns false, with a notice, when it could not be saved. */
  update: (change: (current: FinplanData) => FinplanData, message?: string) => Promise<boolean>;
  /** The projection of a scenario, computed once per data revision. */
  projection: (scenarioId: string) => MonthResult[];
  baseScenarioId: string;
}

const StoreContext = createContext<Store | null>(null);

const describe = (error: unknown): Notice => {
  if (error instanceof InvalidDataError) {
    return { kind: 'error', text: 'Os dados não são válidos, por isso não foram guardados.', details: error.problems };
  }
  if (error instanceof ApiError) {
    if (error.code === 'signed-out') return { kind: 'error', text: error.message, reload: true };
    if (error.code === 'conflict') {
      return { kind: 'error', text: 'Os dados foram alterados noutra janela ou noutro dispositivo. Recarregue a página para continuar.' };
    }
    if (error.code === 'invalid-data') {
      return { kind: 'error', text: 'O ficheiro de dados não é válido.', details: error.problems };
    }
    return { kind: 'error', text: error.message };
  }
  return { kind: 'error', text: error instanceof Error ? error.message : 'Erro inesperado.' };
};

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<StoreState>({ status: 'loading', data: null, file: '' });
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const cache = useRef<{ revision: number; results: Map<string, MonthResult[]> }>({ revision: -1, results: new Map() });

  // Confirmations fade on their own; errors stay until closed.
  useEffect(() => {
    if (notice?.kind !== 'success') return;
    const timer = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const reload = useCallback(async () => {
    try {
      const { data, file } = await api.load();
      setState({ status: data ? 'ready' : 'empty', data, file });
    } catch (error) {
      setState({ status: 'failed', data: null, file: '', failure: describe(error) });
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const persist = useCallback(async (raw: unknown, baseRevision: number | null, message?: string): Promise<boolean> => {
    setSaving(true);
    try {
      const { data, file } = await api.save(parseData(raw), baseRevision);
      setState({ status: 'ready', data, file });
      setNotice(message ? { kind: 'success', text: message } : null);
      return true;
    } catch (error) {
      setNotice(describe(error));
      return false;
    } finally {
      setSaving(false);
    }
  }, []);

  const store = useMemo<Store | ReadyStore>(() => {
    const common: Store = {
      ...state,
      saving,
      notice,
      dismissNotice: () => setNotice(null),
      reload,
      replaceAll: (raw, message) => persist(raw, null, message),
      adopt: (data, message) => {
        setState((previous) => ({ ...previous, status: 'ready', data }));
        setNotice({ kind: 'success', text: message });
      },
    };
    const data = state.data;
    if (!data) return common;
    const ready: ReadyStore = {
      ...common,
      data,
      baseScenarioId: data.scenarios[0]!.id,
      update: (change, message) => {
        try {
          return persist(change(data), data.revision, message);
        } catch (error) {
          setNotice(describe(error));
          return Promise.resolve(false);
        }
      },
      projection: (scenarioId) => {
        if (cache.current.revision !== data.revision) cache.current = { revision: data.revision, results: new Map() };
        let results = cache.current.results.get(scenarioId);
        if (!results) {
          results = project(data, scenarioId);
          cache.current.results.set(scenarioId, results);
        }
        return results;
      },
    };
    return ready;
  }, [state, saving, notice, reload, persist]);

  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>;
}

export function useStore(): Store {
  const store = useContext(StoreContext);
  if (!store) throw new Error('StoreProvider is missing');
  return store;
}

/** For screens that only render once the data is loaded. */
export function useData(): ReadyStore {
  const store = useStore();
  if (!store.data) throw new Error('The data is not loaded');
  return store as ReadyStore;
}
