import { Hono } from 'hono';
import { InvalidDataError } from '../domain/schema';
import { ConflictError, MirrorError, NotFoundError, type Storage } from './storage';

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

const hostnameOf = (value: string | undefined): string | null => {
  if (!value) return null;
  try {
    return new URL(value.includes('://') ? value : `http://${value}`).hostname;
  } catch {
    return null;
  }
};

/**
 * The API of the local server. It only answers requests made from this computer:
 * a page on another site cannot read or change the data through the browser.
 */
export function createApi(storage: Storage): Hono {
  const app = new Hono();

  app.use('*', async (context, next) => {
    const host = hostnameOf(context.req.header('host'));
    const origin = context.req.header('origin');
    if (!host || !LOCAL_HOSTS.has(host) || (origin !== undefined && !LOCAL_HOSTS.has(hostnameOf(origin) ?? ''))) {
      return context.json({ error: 'forbidden', message: 'Only local requests are accepted' }, 403);
    }
    await next();
  });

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

  app.get('/api/data', (context) => {
    const data = storage.load();
    if (!data) return context.json({ error: 'no-data', message: 'There is no data file yet', file: storage.file }, 404);
    return context.json({ data, file: storage.file });
  });

  app.put('/api/data', async (context) => {
    const body = (await context.req.json()) as { data?: unknown; baseRevision?: unknown };
    const baseRevision = typeof body.baseRevision === 'number' ? body.baseRevision : null;
    return context.json({ data: storage.save(body.data, baseRevision), file: storage.file });
  });

  app.get('/api/backups', (context) => context.json({ backups: storage.listBackups() }));

  app.post('/api/backups/:name/restore', (context) =>
    context.json({ data: storage.restore(context.req.param('name')), file: storage.file }));

  app.get('/api/mirror', (context) => context.json(storage.mirror()));

  app.put('/api/mirror', async (context) => {
    const body = (await context.req.json()) as { dir?: unknown };
    return context.json(storage.setMirror(typeof body.dir === 'string' ? body.dir : null));
  });

  app.all('/api/*', (context) => context.json({ error: 'not-found', message: 'Unknown endpoint' }, 404));

  return app;
}
