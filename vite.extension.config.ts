import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { normalizeServerOrigin } from './web/logic';

function copyExtensionAssets(defaultServerUrl: string): Plugin {
  return {
    name: 'copy-extension-assets',
    closeBundle() {
      const outDir = resolve(__dirname, 'dist-ext');
      const iconsOut = resolve(outDir, 'icons');
      mkdirSync(iconsOut, { recursive: true });
      copyFileSync(resolve(__dirname, 'extension/manifest.json'), resolve(outDir, 'manifest.json'));
      writeFileSync(
        resolve(outDir, 'config.json'),
        `${JSON.stringify({ defaultServerUrl }, null, 2)}\n`,
        'utf-8',
      );
      for (const size of [16, 48, 128]) {
        copyFileSync(resolve(__dirname, `extension/icons/icon-${size}.png`), resolve(iconsOut, `icon-${size}.png`));
      }
      console.log(`[extension] default server URL: ${defaultServerUrl}`);
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const rawServerUrl = (
    process.env.VITE_DEFAULT_SERVER_URL ||
    env.VITE_DEFAULT_SERVER_URL ||
    process.env.APP_ORIGIN ||
    env.APP_ORIGIN ||
    'http://127.0.0.1:8080'
  ).trim();
  const defaultServerUrl = normalizeServerOrigin(rawServerUrl);
  return {
    base: './',
    plugins: [react(), copyExtensionAssets(defaultServerUrl)],
    define: {
      __EXTENSION__: JSON.stringify(true),
      __DEFAULT_SERVER_URL__: JSON.stringify(defaultServerUrl),
    },
    build: {
      outDir: 'dist-ext',
      emptyOutDir: true,
      rollupOptions: {
        input: {
          newtab: resolve(__dirname, 'newtab.html'),
        },
      },
    },
  };
});
