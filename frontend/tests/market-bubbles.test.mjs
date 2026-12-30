import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";

const read = (path) => readFileSync(new URL(path, import.meta.url));
function moduleFor(file) {
  const api = {};
  runInNewContext(
    ts.transpileModule(read("../src/components/bubble/" + file + ".ts").toString(), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    { exports: api, require: () => THREE },
  );
  return api;
}

test("every optical material and Blender module is pinned on the asset CDN", () => {
  const cdn = JSON.parse(read("../../backend/app/data/asset_cdn.json"));
  for (const file of ["orrery-v1.glb", "gel-8192-v1.ktx2", "gel-2048-v1.ktx2"]) {
    const key = "3d/bubbles/" + file;
    const data = read("../public/" + key);
    const digest = createHash("sha256").update(data).digest("hex");
    assert.equal(cdn.published_sha256[key], digest);
    assert.equal(cdn.files[key], createHash("sha1").update(data).digest("hex"));
    assert.equal(cdn.routes[key], "objects/" + digest + "." + file.split(".").pop());
    if (file.endsWith("ktx2")) {
      const side = Number(file.split("-")[1]);
      assert.equal(data.readUInt32LE(20), side);
      assert.equal(data.readUInt32LE(24), side);
      assert.equal(data.readUInt32LE(40), Math.log2(side) + 1);
      assert.equal(data.readUInt32LE(44), 1);
    }
  }
});
test("the orrery decodes into three metallic sections and two closed lens meshes", async () => {
  const bytes = read("../public/3d/bubbles/orrery-v1.glb");
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const { scene } = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), "");
  for (const name of ["Bezel", "Reticle", "Gallery", "Lens", "LensTouch"]) {
    const g = scene.getObjectByName(name).geometry;
    assert.ok(g.attributes.normal && g.index.count > 1000);
    if (name.startsWith("Lens")) {
      g.computeBoundingSphere();
      assert.ok(Math.abs(g.boundingSphere.radius - 1) < 0.001);
    } else assert.ok(g.attributes.color);
  }
});
test("ranked lenses keep distinct centers across aspect ratios and recover after dragging", () => {
  const { Droplets, Skin } = moduleFor("droplets");
  for (const [x, y] of [
    [700, 420],
    [310, 370],
    [620, 198],
    [380, 700],
  ]) {
    const fluid = new Droplets();
    const unit = (fluid.unit = Math.sqrt((4 * x * y * 0.36) / Math.PI / 20));
    fluid.half.set(x, y, unit);
    const bodies = Array.from({ length: 20 }, (_, i) => {
      const r = unit * (i === 0 ? 1.88 : i === 1 ? 1.57 : 0.84);
      return {
        r,
        targetR: r,
        seed: i * 0.376,
        skin: new Skin(),
        p: new THREE.Vector3(),
        v: new THREE.Vector3(),
        impact: new THREE.Vector3(),
        age: 0,
        wobble: 0,
      };
    });
    fluid.place(bodies);
    assert.equal(bodies[0].p.x, 0);
    for (const a of bodies) {
      assert.ok(Math.abs(a.p.x) + a.r <= x && Math.abs(a.p.y) + a.r <= y);
      for (const b of bodies) if (b !== a) assert.ok(a.p.distanceTo(b.p) > 0.91 * (a.r + b.r));
    }
    fluid.held = bodies[0];
    fluid.target.set(x, y, 0);
    for (let i = 0; i < 45; i++) fluid.advance(bodies, 1 / 60, null);
    fluid.held = null;
    for (let i = 0; i < 300; i++) fluid.advance(bodies, 1 / 60, null);
    assert.ok(bodies[0].p.length() < unit * 1.2);
    assert.ok(bodies.every((o) => Number.isFinite(o.p.length())));
  }
});
test("the curved price chart preserves sample order and suppresses missing data", () => {
  const { PriceRibbon } = moduleFor("priceRibbon");
  const ribbon = new PriceRibbon();
  ribbon.plot([123, 124, 119, 126], new THREE.Color());
  const p = ribbon.children[0].geometry.attributes.position;
  assert.equal(p.count, 8);
  assert.ok(p.getX(0) < p.getX(6) && p.getY(2) > p.getY(4));
  ribbon.plot([120], new THREE.Color());
  assert.equal(ribbon.visible, false);
  ribbon.dispose();
});
