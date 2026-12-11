import { writeFileSync } from 'node:fs';
import { oceanField, randomSequence, tidewaterSlopeTile } from '../../src/neo/waveZone/oceanFields.ts';

for (const size of [256, 512]) {
  const path = new URL(`../../public/3d/wave-zone/ocean-${size}.bin`, import.meta.url);
  writeFileSync(path, Buffer.concat([oceanField(randomSequence(), size), tidewaterSlopeTile(size)]));
}
