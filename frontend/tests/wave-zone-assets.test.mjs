// node --test tests/wave-zone-assets.test.mjs (Node 24)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { oceanField, randomSequence, tidewaterSlopeTile } from '../src/neo/waveZone/oceanFields.ts';
import * as THREE from 'three';
import { coastalStone, granite, firCrown, ridgeProfile } from '../src/neo/waveZone/shoreMaterials.ts';
import { contactShade } from '../src/neo/waveZone/contactShade.ts';
import { fabricPanel, welt } from '../src/neo/waveZone/upholstery.ts';

for (const size of [256, 512]) {
  test(`packed ocean textures match their procedural fallback at ${size}px`, () => {
    const bytes = size * size * 4;
    const asset = readFileSync(new URL(`../public/3d/wave-zone/ocean-${size}.bin`, import.meta.url));
    assert.equal(asset.length, bytes * 2);
    assert.ok(asset.subarray(0, bytes).equals(oceanField(randomSequence(), size)));
    assert.ok(asset.subarray(bytes).equals(tidewaterSlopeTile(size)));
  });
}

test('coastal silhouettes have finite triangles and the granite has no open edges', () => {
  const rock = granite(), crown = firCrown();
  const vertex = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
  for (const g of [rock, crown]) {
    const p = g.attributes.position;
    assert.equal(p.count % 3, 0);
    assert.ok(g.attributes.normal.array.every(Number.isFinite));
    for (let i = 0; i < p.count; i += 3) {
      vertex.fromBufferAttribute(p, i);
      a.fromBufferAttribute(p, i + 1).sub(vertex);
      b.fromBufferAttribute(p, i + 2).sub(vertex);
      assert.ok(a.cross(b).lengthSq() > 1e-12);
    }
  }
  assert.equal(crown.attributes.color.count, crown.attributes.position.count);
  const p = rock.attributes.position, edges = new Map();
  const key = i => vertex.fromBufferAttribute(p, i).toArray().join(',');
  for (let i = 0; i < p.count; i++) {
    const edge = [key(i), key(i % 3 === 2 ? i - 2 : i + 1)].sort().join('|');
    edges.set(edge, (edges.get(edge) || 0) + 1);
  }
  assert.ok([...edges.values()].every(count => count === 2));
  crown.dispose();
  rock.dispose();
});

test('the highest ridge hides distant lights while surf follows the closest wet stone', () => {
  const {profile, sample} = ridgeProfile(-15);
  sample(-240, 15, -320, true);
  sample(-210, 2, -280, true);
  sample(-180, -15, -240, false);
  sample(-198, -14.9, -264, false);
  sample(-150, -10, -200, false);
  const {data,width} = profile.image;
  const bin = Math.floor(Math.atan2(3,4)*width*2/Math.PI)*4;
  assert.equal(data[bin]/2,34);
  assert.equal(data[bin+1]*4,400);
  assert.equal((data[bin+2]*256+data[bin+3])/64,300);
  assert.equal(data[0],0);
  assert.equal(profile.magFilter,THREE.LinearFilter);
  profile.dispose();
});

test('coastal stone reuses the garden maps and tracks sky and wave time', () => {
  const maps = { color: new THREE.Texture(), normal: new THREE.Texture(), arm: new THREE.Texture() };
  const clock = {value:0}, mood = new THREE.Vector2(1,0);
  const field = new THREE.DataTexture();
  const material = coastalStone(maps, -14.88, clock, mood, field);
  const u = material.uniforms;
  assert.equal(u.rockColor.value, maps.color);
  assert.equal(u.rockNormal.value, maps.normal);
  assert.equal(u.rockArm.value, maps.arm);
  assert.equal(u.field.value,field);
  mood.set(0,1);
  clock.value += 1;
  assert.equal(u.mood.value.y, 1);
  assert.equal(u.clock.value, 1);
  material.dispose();
  field.dispose();
  Object.values(maps).forEach(t => t.dispose());
});

test('contact shadows use the current off-axis projection at every zoom level', () => {
  const camera = new THREE.PerspectiveCamera(78, 1, .04, 4000);
  const shade = contactShade(camera);
  const inverse = shade.uniforms.get('unproject').value;
  const point = new THREE.Vector3(.6, -.45, -4);
  for (const fov of [78, 66, 18]) {
    camera.fov = fov;
    camera.setViewOffset(1100,750,110,42,780,620);
    const result = point.clone().applyMatrix4(camera.projectionMatrix).applyMatrix4(inverse);
    assert.ok(result.distanceTo(point) < 1e-9);
  }
  shade.dispose();
});

test('seat and backrest have a raised crown and continuous seams', () => {
  for (const back of [false, true]) {
    const size = back ? [1.48, .56, .27] : [1.52, .215, 1.24];
    const axis = back ? 'z' : 'y';
    const depth = size[back ? 2 : 1] / 2;
    const {geometry, surface} = fabricPanel(size, back ? .11 : .064, .56, p => {
      p[axis] += .01 * (1 - (p.x * 2 / size[0]) ** 2);
    });
    const {position, normal, uv} = geometry.attributes;
    const seen = new Map();
    const point = new THREE.Vector3(), n = new THREE.Vector3();
    let peak = 0, shared = 0;
    for (let i=0; i<position.count; ++i) {
      point.fromBufferAttribute(position,i);
      n.fromBufferAttribute(normal,i);
      assert.ok(Math.abs(n.length() - 1) < 1e-5);
      peak = Math.max(peak, point[axis]);
      const key = point.toArray().join(',');
      if (seen.has(key)) {
        shared++;
        assert.ok(n.distanceTo(seen.get(key)) < 1e-6);
      } else seen.set(key,n.clone());
    }
    assert.ok(shared > 100);
    assert.ok(Math.abs(peak - depth - .01) < 1e-6);
    assert.ok(uv.array.every(Number.isFinite));
    const points = welt(size,back,surface);
    for (let i=0; i<points.length; ++i) {
      const step = points[i].distanceTo(points[(i+1)%points.length]);
      assert.ok(step > 0 && step < .09);
    }
    geometry.dispose();
  }
});
