import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { gunzipSync } from 'node:zlib';
import ts from 'typescript';
import * as three from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const read = path => readFileSync(new URL(path, import.meta.url));
const FLOOR = JSON.parse(read('../src/exchange/layout.json'));
const api = {};
vm.runInNewContext(ts.transpileModule(read('../src/exchange/interior.ts').toString(), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: api, require: name => name === 'three' ? three : { FLOOR } });

function baseHall() {
  const model = new three.Group();
  const props = new three.Group();
  props.name = 'Props_0';
  const chair = new three.Mesh(new three.BoxGeometry(), new three.MeshStandardMaterial());
  chair.material.name = 'Espresso saddle leather';
  props.add(chair);
  model.add(props);
  return { model, chair };
}

test('incomplete kit leaves existing furniture visible', () => {
  const { model, chair } = baseHall();
  assert.equal(api.installInterior(new three.Group(), model, false), undefined);
  assert.equal(chair.visible, true);
});

test('shipped hall modules decode and survive mobile culling and re-entry', async () => {
  const glb = read('../public/3d/exchange-floor/interior-v6.glb');
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const { scene } = await loader.parseAsync(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength), '');
  const { model, chair } = baseHall();
  const result = api.installInterior(scene, model, true);
  assert.equal(chair.visible, false);
  const seats = result.group.getObjectByName('Chair_Saddle');
  assert.equal(result.group.getObjectByName('Drum_Nickel').count, 12);
  assert.equal(result.group.getObjectByName('Roof_Gunmetal').count, 48);
  assert.equal(result.group.getObjectByName('Panel_Polymer').count,
    FLOOR.screens.filter(s => ['counter', 'desk'].includes(s.kind)).length);
  assert.equal(seats.count, FLOOR.seats.length);
  assert.ok(seats.geometry.hasAttribute('color'));
  const seam = result.group.getObjectByName('Stitch_Flax');
  assert.equal(seam.count, FLOOR.seats.length);
  for (const [i, {r,t}] of FLOOR.seats.entries()) {
    const mat = new three.Matrix4();
    seam.getMatrixAt(i, mat);
    const a = t*Math.PI/180 - .08/r;
    const center = new three.Vector3((r+.48)*Math.sin(a), .775, (r+.48)*Math.cos(a));
    assert.ok(center.distanceTo(new three.Vector3().setFromMatrixPosition(mat)) < .0001);
  }
  const foliage = result.group.getObjectByName('Foliage_Leaf0');
  assert.equal(foliage.count, FLOOR.lounges.length);
  assert.ok(foliage.geometry.hasAttribute('color'));
  assert.equal(foliage.material.map.generateMipmaps, true);
  result.light(0, 0);
  const daylight = foliage.material.emissiveIntensity;
  result.light(1, 0);
  assert.ok(foliage.material.emissiveIntensity < daylight * .1);
  foliage.geometry.computeBoundingBox();
  assert.ok(foliage.geometry.boundingBox.max.y > 1.65);
  const original = seats.instanceMatrix.array.slice();
  const leather = seats.instanceColor.array.slice();
  assert.ok(new Set(leather).size > 2);
  const kits = ['Ledger', 'Headset', 'Succulent'].map(prefix =>
    result.group.children.find(batch => batch.name.startsWith(prefix + '_')).count);
  assert.ok(kits.every(count => count > 0));
  assert.ok(kits.reduce((sum, count) => sum + count, 0) < seats.count);
  for (const batch of result.group.children) {
    assert.ok(Number.isFinite(batch.boundingSphere.radius), batch.name);
    assert.equal(batch.count === 0, batch.name.startsWith('Distant_'), batch.name);
    assert.ok(batch.geometry.hasAttribute('uv'), batch.name);
  }
  const all = { intersectsSphere: () => true };
  const distant = result.group.getObjectByName('Distant_Chair_Saddle');
  assert.ok(distant.geometry.index.count < seats.geometry.index.count * .5);
  for (const eye of [new three.Vector3(0, 1.6, 10), new three.Vector3(0, 1.6, -10)]) {
    result.update(all, eye);
    assert.ok(distant.count && seats.count);
    assert.equal(distant.count + seats.count, FLOOR.seats.length);
    // A chair keeps its exact placement and leather colour across both batches.
    const slots = new Map();
    for (const batch of [seats, distant]) {
      for (let i = 0; i < batch.count; i++) {
        slots.set(batch.instanceMatrix.array.slice(16*i, 16*i+16).join(), batch.instanceColor.getX(i));
      }
    }
    for (let i = 0; i < FLOOR.seats.length; i++) {
      assert.equal(slots.get(original.slice(16*i, 16*i+16).join()), leather[i*3]);
    }
  }
  result.update(all, new three.Vector3(0, 10, 0));
  assert.equal(seam.count, 0);
  result.update(all, new three.Vector3(2.628, 1.6, 8.696));
  assert.ok(seam.count > 0 && seam.count < seats.count);
  result.update({ intersectsSphere: sphere => sphere.center.x > 0 });
  assert.equal(distant.count, 0);
  assert.ok(seats.count > 0 && seats.count < FLOOR.seats.length);
  result.update({ intersectsSphere: () => true });
  assert.equal(seats.count, FLOOR.seats.length);
  assert.deepEqual(seats.instanceMatrix.array, original);
  assert.deepEqual(seats.instanceColor.array, leather);
  model.add(result.group);
  result.dispose();
  assert.equal(result.group.parent, null);
});

test('hall light volume uses X, Z, Y coordinates with independent emitter channels', () => {
  const data = gunzipSync(read('../public/3d/exchange-floor/hall-light-v2.bin'));
  assert.equal(data.length, 192 * 192 * 72 * 4);
  function sample(x, y, z) {
    const ix = Math.floor((x+27)*192/54), iz = Math.floor((z+27)*192/54);
    const iy = Math.floor((y+.5)*72/21);
    const start = ((iy*192+iz)*192+ix)*4;
    return data.subarray(start, start+4);
  }
  const seat = FLOOR.seats[0];
  const a = seat.t * Math.PI/180, r = seat.r + .39;
  const panel = sample(r*Math.sin(a), 1.04, r*Math.cos(a));
  assert.ok(panel[3] > sample(0, 1, 18)[3]);
  assert.ok(sample(0, 6, 24.86)[1] > sample(0, 6, 18)[1]);
  assert.ok(sample(0, 5, 25.42)[2] < sample(0, 5, 24.12)[2]);
  assert.ok(sample(0, 9.8, 14)[0] > sample(0, 9.8, 23)[0]);
});

test('Cycles volume separates the four lighting rigs and keeps the central cyan spill local', () => {
  const data = gunzipSync(read('../public/3d/exchange-floor/bounce-v1.bin'));
  assert.equal(data.length, 96 * 96 * 24 * 4);
  const mean = (c, lo, hi) => {
    let sum = 0, count = 0;
    for (let i = 0; i < data.length / 4; i++) {
      const radius = Math.hypot(i % 96 - 47.5, Math.floor(i / 96) % 96 - 47.5) * 54 / 96;
      if (radius >= lo && radius < hi) { sum += data[i * 4 + c]; count++; }
    }
    return sum / count;
  };
  assert.ok(mean(0, 8, 13) > 20);
  assert.ok(mean(1, 0, 26) > 1);
  assert.ok(mean(2, 18, 23) > mean(2, 0, 5));
  assert.ok(mean(3, 0, 5) > mean(3, 18, 23));
});

test('stone colour and matching slope maps ship at the expected sizes', () => {
  for (const [name, size] of [
    ['calcite-4k-v1', 4096], ['honing-4k-v1', 4096], ['calcite-8k-v2', 8192], ['honing-4k-v2', 4096],
  ]) {
    const image = read(`../public/3d/exchange-floor/atelier/${name}.webp`);
    assert.equal(image.toString('ascii', 8, 16), 'WEBPVP8 ');
    assert.equal(image.readUInt16LE(26) & 0x3fff, size);
    assert.equal(image.readUInt16LE(28) & 0x3fff, size);
  }
});

test('desktop fittings contain printable key faces and separate controls', async () => {
  const glb = read('../public/3d/exchange-floor/joinery-v2.glb');
  const { scene } = await new GLTFLoader().parseAsync(
    glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength), '');
  const keys = scene.children.find(mesh => mesh.name.startsWith('Keyboard_Ivory'));
  keys.geometry.computeBoundingBox();
  const {min, max} = keys.geometry.boundingBox;
  assert.ok(min.y > .006 && max.y < .011);
  assert.ok(max.x - min.x > .38 && max.z - min.z > .08);
  assert.ok(scene.getObjectByName('Mouse_Rubber').geometry.index.count > 100);
  assert.ok(scene.getObjectByName('Intercom_Status'));
});

test('solar visibility has separate day and sunset paths through the roof', () => {
  const data = gunzipSync(read('../public/3d/exchange-floor/shafts-v1.bin'));
  assert.equal(data.length, 144 * 144 * 56 * 2);
  const average = (from, channel) => {
    let sum = 0;
    for (let layer = from; layer < from + 10; layer++)
      for (let z = 48; z < 96; z++)
        for (let x = 48; x < 96; x++)
          sum += data[((layer * 144 + z) * 144 + x) * 2 + channel];
    return sum / (10 * 48 * 48);
  };
  // At the lower centre the west key is behind the galleries. It reaches
  // the upper floors, while the midday key reaches the trading floor.
  assert.ok(average(8, 0) > 75);
  assert.ok(average(8, 1) < 10);
  assert.ok(average(42, 1) > 25);
});

test('river meshes have closed caps, valid normals and wheels on the pavement', () => {
  const river = {};
  vm.runInNewContext(ts.transpileModule(read('../src/exchange/riverModels.ts').toString(), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports: river, require: () => three });
  function check(part) {
    const { position, normal } = part.attributes;
    assert.equal(normal.count, position.count);
    assert.ok(position.array.every(Number.isFinite));
    for (let i = 0; i < normal.count; i++)
      assert.ok(new three.Vector3().fromBufferAttribute(normal, i).length() > .99);
    assert.ok(part.index.array.every(v => v < position.count));
    part.computeBoundingBox();
    part.dispose();
  }
  const heights = [];
  for (const style of [0, 1, 2]) {
    const bounds = new three.Box3();
    river.vehicle(0xffffff, style, part => { check(part); bounds.union(part.boundingBox); });
    assert.ok(Math.abs(bounds.min.y) < .002);
    assert.ok(bounds.max.z < .19 && bounds.min.z > -.19);
    heights.push(bounds.max.y);
  }
  assert.equal(new Set(heights).size, 3);
  const hulls = [];
  river.commuterBoat(part => {
    check(part);
    if (part.boundingBox.min.y < 0) hulls.push(part.boundingBox);
  });
  assert.equal(hulls.length, 2);
  assert.ok(hulls[0].max.z < hulls[1].min.z);
});
