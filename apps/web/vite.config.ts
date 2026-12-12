import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// GitHub Pages serves the site under /<repo>/ (DECISIONS D-01).
const repo = process.env.GITHUB_REPOSITORY?.split('/')[1];
const base = process.env.VITE_BASE ?? `/${repo ?? 'liefo'}/`;

export default defineConfig({
  base,
  // the commit the page is built from (D-312), to set against the function's
  define: { __LIEFO_COMMIT__: JSON.stringify(process.env.GITHUB_SHA ?? 'dev') },
  plugins: [react()],
  worker: { format: 'es' },
  build: { target: 'es2022', sourcemap: true, chunkSizeWarningLimit: 1500 },
  server: { port: 5173 },
  preview: { port: 4173 },
});
