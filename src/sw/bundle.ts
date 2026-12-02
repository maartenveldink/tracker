/**
 * Build-time helper (Node only, never imported by the app): bundles `pushSw.ts` with esbuild into
 * one small IIFE script. Used by the `pushServiceWorker` plugin in `vite.config.ts` (emits
 * `push-sw.js`, loaded via `workbox.importScripts`) and by `bundle.test.ts` (no React/Dexie/DOM).
 */
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

export const PUSH_SW_FILE = 'push-sw.js';

export async function bundlePushSw(): Promise<{ code: string; inputs: string[] }> {
  const result = await build({
    entryPoints: [fileURLToPath(new URL('./pushSw.ts', import.meta.url))],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2020',
    minify: true,
    legalComments: 'none',
    write: false,
    metafile: true,
    logLevel: 'silent',
  });
  const code = result.outputFiles[0]?.text ?? '';
  return { code, inputs: Object.keys(result.metafile.inputs) };
}
