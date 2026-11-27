import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist/web', emptyOutDir: true },
  server: {
    host: '127.0.0.1',
    port: 4781,
    strictPort: true,
    proxy: { '/api': 'http://127.0.0.1:4780' },
  },
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
});
