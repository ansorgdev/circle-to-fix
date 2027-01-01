import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: path.resolve(rootDir, 'playground'),
  plugins: [react()],
  server: {
    port: 5173,
    fs: {
      allow: [rootDir],
    },
  },
});
