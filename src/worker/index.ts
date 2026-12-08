// Cloudflare Worker: every request passes the Access check, then /api/* goes to the API over R2
// and everything else to the built web app in the assets binding.
import type { R2Bucket } from '@cloudflare/workers-types';
import { Hono, type MiddlewareHandler } from 'hono';
import { createApi } from '../server/app';
import { accessGuard, type KeyLoader } from './access';
import { R2Store } from './r2-store';

/** The assets binding, typed by hand: the Fetcher in workers-types brings its own Request and Response. */
export interface AssetsFetcher {
  fetch(request: Request): Promise<Response>;
}

export interface Env {
  DATA: R2Bucket;
  ASSETS: AssetsFetcher;
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
  ALLOWED_EMAILS: string;
}

// The Access guard in front of the whole app already decided who may call the API.
const passThrough: MiddlewareHandler = async (_context, next) => {
  await next();
};

export function createWorkerApp(env: Env, options: { load?: KeyLoader } = {}): Hono {
  const app = new Hono();
  app.use(
    '*',
    accessGuard({ teamDomain: env.ACCESS_TEAM_DOMAIN, audience: env.ACCESS_AUD, allowedEmails: env.ALLOWED_EMAILS, load: options.load }),
  );
  app.use('*', async (context, next) => {
    const origin = context.req.header('Origin');
    if (origin !== undefined) {
      let host: string | null = null;
      try { host = new URL(origin).host; } catch { host = null; }
      if (host !== new URL(context.req.url).host) {
        return context.json({ error: 'forbidden', message: 'Pedido de outra origem.' }, 403);
      }
    }
    await next();
  });
  app.route('/', createApi(new R2Store(env.DATA), { guard: passThrough }));
  app.all('*', (context) => env.ASSETS.fetch(context.req.raw));
  return app;
}

export default {
  // Built per request: env comes with the request. Access signing keys stay cached across requests.
  async fetch(request: Request, env: Env, _ctx: unknown): Promise<Response> {
    return createWorkerApp(env).fetch(request);
  },
};
