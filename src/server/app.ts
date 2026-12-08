import { Hono, type MiddlewareHandler } from 'hono';
import { InvalidDataError } from '../domain/schema';
import { ConflictError, MirrorError, NotFoundError, type DataStore } from './store';

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

const hostnameOf = (value: string | undefined): string | null => {
  if (!value) return null;
  try {
    return new URL(value.includes('://') ? value : `http://${value}`).hostname;
  } catch {
    return null;
  }
};

/** Only answers requests made from this computer: a page on another site cannot read or change the data. */
export const localOnly: MiddlewareHandler = async (context, next) => {
  const host = hostnameOf(context.req.header('host'));
  const origin = context.req.header('origin');
  if (!host || !LOCAL_HOSTS.has(host) || (origin !== undefined && !LOCAL_HOSTS.has(hostnameOf(origin) ?? ''))) {
    return context.json({ error: 'forbidden', message: 'Only local requests are accepted' }, 403);
  }
  await next();
};

/** The API of the app over any data store. The guard decides who may call it. */
export function createApi(store: DataStore, options: { guard?: MiddlewareHandler } = {}): Hono {
  const app = new Hono();

  app.use('*', options.guard ?? localOnly);

  app.onError((error, context) => {
    if (error instanceof InvalidDataError) {
      return context.json({ error: 'invalid-data', message: error.message, problems: error.problems }, 422);
    }
    if (error instanceof ConflictError) {
      return context.json({ error: 'conflict', message: error.message, currentRevision: error.currentRevision }, 409);
    }
    if (error instanceof NotFoundError) {
      return context.json({ error: 'not-found', message: error.message }, 404);
    }
    if (error instanceof MirrorError) {
      return context.json({ error: 'invalid-mirror', message: error.message }, 400);
    }
    if (error instanceof SyntaxError) {
      return context.json({ error: 'invalid-json', message: 'The content is not valid JSON' }, 400);
    }
    console.error(error);
    return context.json({ error: 'internal', message: 'Unexpected error' }, 500);
  });

  app.get('/api/data', async (context) => {
    const data = await store.load();
    if (!data) return context.json({ error: 'no-data', message: 'There is no data file yet', file: store.location }, 404);
    return context.json({ data, file: store.location });
  });

  app.put('/api/data', async (context) => {
    const body = (await context.req.json()) as { data?: unknown; baseRevision?: unknown };
    const baseRevision = typeof body.baseRevision === 'number' ? body.baseRevision : null;
    return context.json({ data: await store.save(body.data, baseRevision), file: store.location });
  });

  app.get('/api/backups', async (context) => context.json({ backups: await store.listBackups() }));

  app.post('/api/backups/:name/restore', async (context) =>
    context.json({ data: await store.restore(context.req.param('name')), file: store.location }));

  app.get('/api/mirror', (context) =>
    context.json(store.mirror ? { supported: true, ...store.mirror.status() } : { supported: false, dir: null, copiedAt: null, error: null }));

  app.put('/api/mirror', async (context) => {
    if (!store.mirror) return context.json({ error: 'not-found', message: 'Not supported here' }, 404);
    const body = (await context.req.json()) as { dir?: unknown };
    return context.json({ supported: true, ...store.mirror.set(typeof body.dir === 'string' ? body.dir : null) });
  });

  app.all('/api/*', (context) => context.json({ error: 'not-found', message: 'Unknown endpoint' }, 404));

  return app;
}
