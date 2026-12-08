import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative } from 'node:path';
import { createApi } from './app';
import { Storage } from './storage';

const port = Number(process.env.FINPLAN_PORT ?? 4780);
const dataDir = process.env.FINPLAN_DIR ?? join(homedir(), '.finplan');
const webDir = join(import.meta.dirname, '..', '..', 'dist', 'web');

const app = createApi(new Storage(dataDir).asDataStore());

if (existsSync(webDir)) {
  const root = relative(process.cwd(), webDir) || '.';
  app.use('*', serveStatic({ root }));
  app.get('*', serveStatic({ root, path: 'index.html' }));
}

// Bound to the loopback address only: the app is not reachable from the network.
serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => {
  console.log(`Finplan: http://127.0.0.1:${port}`);
  console.log(`Data folder: ${dataDir}`);
  if (!existsSync(webDir)) console.log('No built interface found: run "pnpm build", or use "pnpm dev".');
});
