import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  // The app is served from this computer, so one large bundle costs nothing: no size warning below 1.5 MB.
  build: { outDir: 'dist/web', emptyOutDir: true, chunkSizeWarningLimit: 1500 },
  server: {
    host: '127.0.0.1',
    port: 4781,
    strictPort: true,
    proxy: { '/api': 'http://127.0.0.1:4780' },
  },
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
});
