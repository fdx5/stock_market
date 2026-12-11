// node --test tests/wave-zone-assets.test.mjs (Node 24)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { oceanField, randomSequence, tidewaterSlopeTile } from '../src/neo/waveZone/oceanFields.ts';

for (const size of [256, 512]) {
  test(`packed ocean textures match their procedural fallback at ${size}px`, () => {
    const bytes = size * size * 4;
    const asset = readFileSync(new URL(`../public/3d/wave-zone/ocean-${size}.bin`, import.meta.url));
    assert.equal(asset.length, bytes * 2);
    assert.ok(asset.subarray(0, bytes).equals(oceanField(randomSequence(), size)));
    assert.ok(asset.subarray(bytes).equals(tidewaterSlopeTile(size)));
  });
}
