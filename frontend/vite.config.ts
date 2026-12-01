import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { Plugin } from 'vite';

/** Emits sw.js with the list of every built file, so the installed web app works offline. */
function serviceWorker(): Plugin {
  return {
    name: 'ntcs-service-worker',
    apply: 'build',
    generateBundle(_opts, bundle) {
      // fonts: precache the Latin files only; other scripts load on demand when online
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map') && !(f.endsWith('.woff2') || f.endsWith('.woff')) || /-latin-(wght|\d)/.test(f));
      const extra = ['manifest.webmanifest', 'favicon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png'];
      const all = [...new Set([...files, ...extra])].sort();
      const version = createHash('sha256').update(all.join('\n')).digest('hex').slice(0, 12);
      const src = readFileSync(fileURLToPath(new URL('./sw-template.js', import.meta.url)), 'utf8').replace('__VERSION__', version).replace('__FILES__', JSON.stringify(all));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: src });
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    serviceWorker(),
    {
      name: 'ntcs-dev-server-marker',
      apply: 'serve',
      transformIndexHtml: (html) => (process.env.NTCS_SERVER_URL ? html.replace('<head>', '<head>\n    <meta name="ntcs-api" content="same-origin" />') : html),
    },
  ],
  resolve: {
    alias: { '@shared': fileURLToPath(new URL('../shared', import.meta.url)) },
  },
  // With NTCS_SERVER_URL set (e.g. http://127.0.0.1:8787), /api goes to the accounts server and the page
  // is marked so the app uses it; without it the app runs with no server, as the desktop app does.
  server: { port: 5173, fs: { allow: ['..'] }, ...(process.env.NTCS_SERVER_URL ? { proxy: { '/api': process.env.NTCS_SERVER_URL } } : {}) },
  build: { chunkSizeWarningLimit: 1500 },
  // NTCS_SCRIPTS=1 runs the generators in scripts/ (e.g. the component-library doc) instead of the tests
  // NTCS_BENCH=1 runs the performance benchmark (scripts/bench.perf.ts)
  test: { include: process.env.NTCS_BENCH ? ['scripts/bench.perf.ts'] : process.env.NTCS_SCRIPTS ? ['scripts/**/*.test.ts'] : ['tests/**/*.test.ts'], environment: 'node' },
});
