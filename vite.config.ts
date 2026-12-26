import { defineConfig, type Plugin } from 'vite';
import { cpSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const root = import.meta.dirname, app = resolve(root, 'vendor/discobot');
// Discobot's recordings are copied from it, not kept here twice.
const recordings = (): Plugin => ({
  name: 'discobot-recordings',
  buildStart() {
    const from = resolve(app, 'ui/public'), to = resolve(root, 'public');
    if (!existsSync(resolve(from, 'waves.bin'))) throw new Error('Discobot is missing. Run: git submodule update --init');
    cpSync(resolve(from, 'waves.bin'), resolve(to, 'waves.bin'));
    cpSync(resolve(from, 'sounds'), resolve(to, 'sounds'), { recursive: true });
  },
});
export default defineConfig({
  base: '/discobot-segue/',
  plugins: [recordings()],
  resolve: { alias: { '@discobot/engine': resolve(app, 'engine/src/index.ts'), '@app': resolve(app, 'ui/src') } },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  worker: { format: 'es' },
  server: { port: 3300 },
});
