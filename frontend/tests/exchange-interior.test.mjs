import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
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
  const glb = read('../public/3d/exchange-floor/interior-v1.glb');
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const { scene } = await loader.parseAsync(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength), '');
  const { model, chair } = baseHall();
  const result = api.installInterior(scene, model, true);
  assert.equal(chair.visible, false);
  const seats = result.group.getObjectByName('Chair_Saddle');
  assert.equal(seats.count, FLOOR.seats.length);
  assert.ok(seats.geometry.hasAttribute('color'));
  const original = seats.instanceMatrix.array.slice();
  for (const batch of result.group.children) {
    assert.ok(batch.count > 0 && Number.isFinite(batch.boundingSphere.radius), batch.name);
    assert.ok(batch.geometry.hasAttribute('uv'), batch.name);
  }
  result.update({ intersectsSphere: sphere => sphere.center.x > 0 });
  assert.ok(seats.count > 0 && seats.count < FLOOR.seats.length);
  result.update({ intersectsSphere: () => true });
  assert.equal(seats.count, FLOOR.seats.length);
  assert.deepEqual(seats.instanceMatrix.array, original);
  model.add(result.group);
  result.dispose();
  assert.equal(result.group.parent, null);
});
