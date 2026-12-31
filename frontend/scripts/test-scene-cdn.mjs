import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

function load(env) {
  const code = buildSync({
    entryPoints: [fileURLToPath(new URL('../src/staticCdn.ts', import.meta.url))],
    bundle: true, write: false, format: 'esm', define: { 'import.meta.env': JSON.stringify(env) },
  }).outputFiles[0].text;
  return import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
}

test('scene and drone files use the public asset repository', async () => {
  const { cdn } = await load({ DEV: false });
  assert.ok(cdn('/3d/exchange-floor/atelier/calcite-4k-v1.webp').includes('/objects/'));
  assert.ok(cdn('/3d/exchange-floor/atelier/verde.webp').endsWith('/frontend/public/3d/exchange-floor/atelier/verde.webp'));
  for (const file of ['trees-compact.bin','trees-compact.json','dense-twigs.webp','dense-twigs.bc7.gz',
    'dense-twigs.etc2.gz','cars.bin','trees.bin','cars.json','drone/sky.jpg','drone/start.wav','drone/hover.wav']) {
    assert.ok(cdn('/3d/' + file).startsWith('https://fdx5.github.io/kospimap-assets/'));
  }
  for (const file of ['wave-zone/ocean-512.bin','bubbles/crystal-v1.glb','celestial/night.webp']) {
    assert.match(cdn('/3d/' + file), /^https:\/\/cdn\.jsdelivr\.net\/gh\/fdx5\/kospimap-assets@[a-f0-9]{40}\/frontend\/public\//);
  }
});

test('API and external URLs are untouched in all build modes', async () => {
  for (const env of [{ DEV: false }, { DEV: false, VITE_STATIC_CDN: 'http://127.0.0.1:4195/' }, { DEV: true }]) {
    const { cdn } = await load(env);
    for (const url of ['/api/market/board', '//example.org/x', 'https://example.org/x', 'blob:test']) assert.equal(cdn(url), url);
    if (env.DEV || env.VITE_STATIC_CDN) assert.equal(cdn('/3d/cars.bin'), (env.DEV ? '' : 'http://127.0.0.1:4195') + '/3d/cars.bin');
  }
});

test('failed fetch retries on a second edge at the same immutable version', async t => {
  const { fetchStatic, cdn } = await load({ DEV: false });
  const path = '/3d/bubbles/crystal-v1.glb';
  const urls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(url);
    return new Response('', { status: urls.length === 1 ? 503 : 200 });
  });
  assert.equal((await fetchStatic(path)).status, 200);
  assert.deepEqual(urls, [cdn(path), cdn(path).replace('cdn.jsdelivr.net', 'fastly.jsdelivr.net')]);
});

test('cancelling a critical download prevents the delayed retry', async t => {
  const { fetchCriticalStatic } = await load({ DEV: false });
  const stop = new AbortController();
  const calls = t.mock.method(globalThis, 'fetch', (_, { signal }) =>
    new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))));
  const result = fetchCriticalStatic('/3d/bubbles/crystal-v1.glb', stop.signal);
  stop.abort();
  await assert.rejects(result, { name: 'AbortError' });
  assert.equal(calls.mock.callCount(), 1);
});
