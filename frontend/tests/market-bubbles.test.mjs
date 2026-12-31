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
    ts.transpileModule(read("../src/components/" + (file === "usSectorNames" ? "../neo/" : "bubble/") + file + ".ts").toString(), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    { exports: api, require: (id) => id === "three" ? THREE : moduleFor(id.split("/").pop()) },
  );
  return api;
}

test("every optical material and Blender module is pinned on the asset CDN", () => {
  const cdn = JSON.parse(read("../../backend/app/data/asset_cdn.json"));
  for (const file of ["vapor-rg128-v1.bin", "lenses-v2.glb", "crystal-v1.glb", "nebulosa-v1.webp", "gel-8192-v1.ktx2", "gel-2048-v1.ktx2"]) {
    const key = "3d/bubbles/" + file;
    const data = read("../public/" + key);
    const digest = createHash("sha256").update(data).digest("hex");
    assert.equal(cdn.published_sha256[key], digest);
    assert.equal(cdn.files[key], createHash("sha1").update(data).digest("hex"));
    assert.equal(cdn.routes[key], "objects/" + digest + "." + file.split(".").pop());
    if (file.endsWith(".bin")) assert.equal(data.length, 128 ** 3 * 2);
    if (file.endsWith("ktx2")) {
      const side = Number(file.split("-")[1]);
      assert.equal(data.readUInt32LE(20), side);
      assert.equal(data.readUInt32LE(24), side);
      assert.equal(data.readUInt32LE(40), Math.log2(side) + 1);
      assert.equal(data.readUInt32LE(44), 1);
    }
  }
});
test("the glass shell has a rounded profile and the lens set contains no hardware", async () => {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  for (const [file, expected] of [
    ["lenses-v2", ["Lens", "LensMacro", "LensTouch"]],
    ["crystal-v1", ["Crystal"]],
  ]) {
    const bytes = read("../public/3d/bubbles/" + file + ".glb");
    const { scene } = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), "");
    assert.deepEqual(scene.children.map((o) => o.name).sort(), expected);
    for (const mesh of scene.children) {
      const g = mesh.geometry;
      assert.ok(g.attributes.normal && g.index.count > 1000);
      g.computeBoundingSphere();
      if (mesh.name.startsWith("Lens")) assert.ok(Math.abs(g.boundingSphere.radius - 1) < 0.001);
      else assert.ok(g.boundingSphere.radius > 1.69 && g.boundingSphere.radius < Math.sqrt(3));
    }
  }
});
test("lenses collide without input and remain contained after dragging in four aspect ratios", () => {
  const { Droplets, Skin } = moduleFor("droplets");
  for (const [x, y] of [
    [700, 420],
    [310, 370],
    [620, 198],
    [380, 700],
  ]) {
    let hits = 0;
    const fluid = new Droplets((_, __, ___, wall) => { if (!wall) hits++; });
    const unit = (fluid.unit = Math.sqrt((4 * x * y * 0.442) / Math.PI / 20));
    fluid.half.set(x, y, Math.min(x,y)*.64);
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
    const start = bodies.map((o) => o.p.clone());
    for (let i = 0; i < 480; i++) fluid.advance(bodies, 1 / 60, null);
    assert.ok(hits >= 12, String(hits));
    assert.ok(bodies.filter((o, i) => o.p.distanceTo(start[i]) > .5 * unit).length >= 12);
    fluid.held = bodies[0];
    fluid.target.set(x, y, 0);
    for (let i = 0; i < 45; i++) fluid.advance(bodies, 1 / 60, null);
    fluid.held = null;
    for (let i = 0; i < 300; i++) fluid.advance(bodies, 1 / 60, null);
    for (const o of bodies) {
      assert.ok(Math.abs(o.p.x) + .72 * o.r <= x + .001 && Math.abs(o.p.y) + .72 * o.r <= y + .001);
      assert.ok(Math.abs(o.p.z) + .72 * o.r <= fluid.half.z + .001);
    }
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

test("an impact compresses and rebounds from each of the six glass planes", () => {
  const { Droplets, Skin } = moduleFor("droplets");
  const { HALF } = moduleFor("framing");
  for (const axis of ["x", "y", "z"]) for (const sign of [-1, 1]) {
    const hits = [];
    const fluid = new Droplets((o, n, power, wall) => hits.push([n[axis], wall]));
    fluid.half.copy(HALF).multiplyScalar(.985);
    const limit = fluid.half[axis];
    const o = {
      r: 90, targetR: 90, seed: .42, age: 5, wobble: 0, skin: new Skin(),
      p: new THREE.Vector3(), v: new THREE.Vector3(), impact: new THREE.Vector3(),
    };
    o.p[axis] = sign * (limit - o.r - 2);
    o.v[axis] = sign * 220;
    let compressed = false;
    for (let i = 0; i < 36; i++) {
      fluid.advance([o], 1 / 120, null);
      compressed ||= o.skin.pads.some((pad) => pad.w > .02);
      assert.ok(Math.abs(o.p[axis]) + .72 * o.r <= limit);
    }
    assert.deepEqual(hits, [[sign, true]]);
    assert.ok(compressed && sign * o.v[axis] < -65);
    assert.ok(sign * o.p[axis] < limit - o.r);
  }
});

test("a head-on pair separates and transfers momentum without a phantom depth hit", () => {
  const { Droplets, Skin } = moduleFor("droplets");
  const fluid = new Droplets();
  fluid.half.setScalar(550);
  const pair = [-1, 1].map((sign) => ({
    r: 90, targetR: 90, seed: 1, age: 5, wobble: 0, skin: new Skin(),
    p: new THREE.Vector3(sign * 96, 0, 0), v: new THREE.Vector3(-sign * 195, 0, 0),
    impact: new THREE.Vector3(),
  }));
  let compression = 0, rebound = 0;
  for (let i = 0; i < 72; i++) {
    fluid.advance(pair, 1 / 120, null);
    for (const orb of pair) {
      const deformation = orb.skin.strain.clone();
      for (const i of [0, 4, 8]) deformation.elements[i]++;
      assert.ok(Math.abs(deformation.determinant() - 1) < 1e-6);
    }
    compression = Math.min(compression, pair[0].skin.strain.elements[0]);
    rebound = Math.max(rebound, pair[0].skin.strain.elements[0]);
  }
  assert.ok(compression < -.16 && rebound > .045, [compression, rebound].join(","));
  assert.ok(pair[0].impact.dot(pair[1].impact) < -.99);
  assert.ok(pair[0].v.x < -80 && pair[1].v.x > 80);
  assert.ok(pair.every((o) => o.wobble > 0 && o.skin.strain.elements.some((x) => x !== 0)));
  pair[0].p.set(0,0,210);
  pair[1].p.set(0,0,-210);
  fluid.advance(pair,1/120,null);
  assert.ok(pair.every((o) => !o.skin.touching));
});

test("cinema frames the entire wide glass chamber through a seamless 360-degree pass", () => {
  const { cubeView, cinemaView, HALF } = moduleFor("framing");
  assert.equal(HALF.x / HALF.y, 1.25);
  assert.equal(HALF.z, HALF.y);
  for (const [w,h] of [[1232,725],[1440,900],[393,570],[844,390],[320,465],[820,850]]) {
    const home = cubeView(w,h);
    const cam = new THREE.PerspectiveCamera(30,w/h,10,15000);
    const rail = w>930 && h>460;
    const short = h<=460 && w>540;
    for (let t=0; t<=64; t+=.25) {
      const f=cinemaView(w,h,t,home.yaw,home.pitch);
      cam.fov=f.fov;
      cam.setViewOffset(w,h,f.offsetX,f.offsetY,w,h);
      cam.position.copy(f.home);
      cam.lookAt(0,0,0);
      cam.updateMatrixWorld();
      let left=w,right=0,top=h,bottom=0;
      for (const x of [-HALF.x,HALF.x]) for (const y of [-HALF.y,HALF.y]) for (const z of [-HALF.z,HALF.z]) {
        const p=new THREE.Vector3(x,y,z).project(cam);
        left=Math.min(left,(1+p.x)*w/2);
        right=Math.max(right,(1+p.x)*w/2);
        top=Math.min(top,(1-p.y)*h/2);
        bottom=Math.max(bottom,(1-p.y)*h/2);
      }
      assert.ok(left>(rail?277:0) && right<w-(rail?139:0));
      assert.ok(top>(rail?0:short?47:w<=540?80:58));
      assert.ok(bottom<h-(rail?0:short?51:103));
      if(t===32) assert.ok(f.home.z*home.home.z<0);
      if(t===64) assert.ok(f.home.distanceTo(home.home)<1e-6);
    }
  }
});

test("the smoke footprint covers the disc and only cuts transparent corners", () => {
  const geometry = moduleFor("smokeFlow").smokeGeometry();
  const points = geometry.getAttribute("position");
  const indices = geometry.index;
  assert.equal(points.count, 8);
  let area = 0;
  for (let i = 0; i < indices.count; i += 3) {
    const a = indices.getX(i), b = indices.getX(i+1), c = indices.getX(i+2);
    const cross = (points.getX(b)-points.getX(a))*(points.getY(c)-points.getY(a))
      - (points.getX(c)-points.getX(a))*(points.getY(b)-points.getY(a));
    assert.ok(cross > 0);
    area += cross/2;
  }
  for (let i=0; i<points.count; i++) {
    const j=(i+1)%points.count;
    const x=points.getX(i), y=points.getY(i);
    const dx=points.getX(j)-x, dy=points.getY(j)-y;
    assert.ok((x*dy-y*dx)/Math.hypot(dx,dy) >= 1-1e-6);
  }
  assert.ok(area >= Math.PI && area < 3.32);
  geometry.dispose();
});

test("the three vapor streams share a slower smoke clock and one instanced mesh", () => {
  const { createVapor, SMOKE_RATE } = moduleFor("vapor");
  assert.equal(SMOKE_RATE, .30);
  const clock = { value: 0 };
  const mesh = createVapor({ uSmokeTime: clock });
  const packets = mesh.geometry.getAttribute("parcel");
  assert.ok(packets.isInstancedBufferAttribute);
  assert.equal(packets.count, 1344);
  assert.equal(mesh.geometry.instanceCount, packets.count);
  assert.equal(mesh.material.uniforms.uSmokeTime, clock);
  assert.equal(mesh.material.depthWrite, false);
  assert.ok(mesh.renderOrder < 1);
  const occupied = [new Set(), new Set(), new Set()];
  for (let i = 0; i < packets.count; i++) {
    const age = packets.getY(i);
    assert.ok(age >= 0 && age < 1);
    occupied[packets.getX(i)].add(Math.floor(age * 32));
  }
  assert.ok(occupied.every((bins) => bins.size === 32));
  mesh.geometry.dispose();
  mesh.material.dispose();
});

test("movers and weighted sectors include the last market rank and exclude the next", () => {
  const { marketStats } = moduleFor("marketStats");
  for (const [market,n] of [["kospi",500],["kosdaq",200],["nasdaq",200]]) {
    const rows = Array.from({length:n+1}, (_,i) => ({
      code:String(i+1), marcap:i===n-1 ? 1 : 3, close:100, sector:i===0 || i===n-1
        ? market==="nasdaq" ? "Information Technology" : "정보기술" : "금융",
      change_pct:i===n ? 99 : i===n-1 ? -14 : i===0 ? 2 : 1,
    }));
    const stats=marketStats(market,rows);
    assert.equal(stats.count,n);
    assert.equal(stats.movers[0].code,String(n));
    assert.equal(stats.movers.length,3);
    const technology=stats.sectors.find(s => s.sector==="정보기술");
    assert.equal(technology.n,2);
    assert.equal(technology.move,-2);
    assert.equal(marketStats(market,rows.slice(0,35)).count,35);
  }
});

test("pressure projection reduces divergence and confines the wake to the glass", () => {
  const { SmokeFlow } = moduleFor("smokeFlow");
  const flow = new SmokeFlow();
  const { width:x, height:y, depth:z, data } = flow.texture.image;
  const row=x+1, slab=row*(y+1);
  const divergence=()=>{
    const [u,v,w]=flow.velocity;
    let total=0;
    for(let k=0;k<z;k++) for(let j=0;j<y;j++) for(let i=0;i<x;i++){
      const n=i+row*j+slab*k;
      if(!i) assert.ok(u[n]===0 && u[n+x]===0);
      if(!j) assert.ok(v[n]===0 && v[n+row*y]===0);
      if(!k) assert.ok(w[n]===0 && w[n+slab*z]===0);
      total+=(u[n+1]-u[n]+v[n+row]-v[n]+w[n+slab]-w[n])**2;
    }
    return total;
  };
  flow.stir({p:new THREE.Vector3(575,0,0),v:new THREE.Vector3(320,240,-90),r:160});
  const before=divergence();
  flow.project();
  assert.ok(before>0 && divergence()<before*.05);
  flow.advance(1/30,[]);
  assert.ok(data.some(n=>n!==128));
  const frame=data.slice();
  flow.advance(0,[]);
  assert.deepEqual(data,frame);
  flow.advance(1/30,[]);
  assert.ok(data.some(n=>n!==128));
  flow.clear();
  flow.advance(1/30,[]);
  assert.ok(data.every(n=>n===128));
  flow.texture.dispose();
});

test("dragging sheds interpolated smoke at a fixed rate within one bounded mesh", () => {
  const { DragSmoke } = moduleFor("dragSmoke");
  for (const hz of [15, 30, 60, 120]) {
    const smoke = new DragSmoke({});
    const { geometry } = smoke.mesh;
    const origin = geometry.getAttribute("origin");
    const orb = { p: new THREE.Vector3(), tint: new THREE.Color(1, 0, 0), r: 20 };
    smoke.begin(orb, 0);
    for (let i = 1; i <= hz * 10; i++) {
      const t = i / hz;
      orb.p.x = 120 * t;
      smoke.update(t);
      if (i === hz) {
        assert.equal(geometry.instanceCount, 30 * origin.meshPerAttribute);
        for (let k = 0; k < 30; k++) assert.equal(origin.getX(k), 4 * (k + 1));
      }
    }
    assert.equal(geometry.instanceCount, origin.count * origin.meshPerAttribute);
    assert.ok(origin.array.every(Number.isFinite));
    smoke.dispose();
  }
});

test("stationary holds do not emit and released smoke keeps its dye until it fades", () => {
  const { DragSmoke } = moduleFor("dragSmoke");
  const smoke = new DragSmoke({});
  const { geometry } = smoke.mesh;
  const dye = geometry.getAttribute("dye");
  const orb = { p: new THREE.Vector3(), tint: new THREE.Color(1, 0, 0), r: 20 };
  smoke.begin(orb, 0);
  smoke.update(.5);
  assert.equal(smoke.mesh.visible, false);
  orb.p.y = 10;
  smoke.update(.55);
  smoke.end();
  const count = geometry.instanceCount;
  assert.ok(count > 0);
  orb.p.y = 100;
  smoke.update(.8);
  assert.equal(geometry.instanceCount, count);
  assert.equal(smoke.mesh.visible, true);
  orb.tint.setRGB(0, 0, 1);
  smoke.begin(orb, .8);
  orb.p.x = 12;
  smoke.update(.85);
  assert.equal(dye.getX(0), 1);
  assert.equal(dye.getZ(0), 0);
  assert.equal(dye.getZ(count / dye.meshPerAttribute), 1);
  smoke.end();
  smoke.update(4.5);
  assert.equal(smoke.mesh.visible, false);
  smoke.clear();
  assert.equal(geometry.instanceCount, 0);
  smoke.dispose();
});

test("glass stays saturated and distinct with missing, grey and similar logos", () => {
  const { glassTint } = moduleFor("finish");
  const hsl = color => color.getHSL({}, THREE.SRGBColorSpace);
  const blue = new THREE.Color("#1667db");
  const swatches = new Set();
  for (const seed of [0, 2, 4, 6, 8]) {
    const fallback = glassTint(seed);
    assert.equal(glassTint(seed, new THREE.Color("#a9bfd2")).getHex(), fallback.getHex());
    assert.equal(glassTint(seed, new THREE.Color("#8c8c8c")).getHex(), fallback.getHex());
    assert.ok(hsl(fallback).s > .9);
    const dyed = glassTint(seed, blue);
    assert.ok(hsl(dyed).s > .9);
    assert.ok(Math.abs(hsl(dyed).h - hsl(blue).h) <= 15.01 / 360);
    swatches.add(fallback.getHex());
    swatches.add(dyed.getHex());
  }
  assert.equal(swatches.size, 10);
});

test("optical profiles survive sorting and distinguish symbols in the same market", () => {
  const { finishFor } = moduleFor("finish");
  const symbols = Array.from({ length: 150 }, (_, i) => "kospi:" + String(i).padStart(6, "0"));
  const profiles = symbols.map(finishFor);
  assert.deepEqual(symbols.reverse().map(finishFor).reverse(), profiles);
  assert.equal(new Set(profiles.map(p => p[0])).size, 5);
  assert.equal(new Set(profiles.map(p => p[1])).size, profiles.length);
  assert.ok(profiles.every(([,angle,gloss,grain]) =>
    Math.abs(angle) <= Math.PI && gloss >= 0 && gloss <= 1 && grain > 0));
});

// Exercise the same public feed used by the stock detail room. The fake
// client records only fixture arguments and never opens a network connection.
test("discussion feed preserves the detail room's source, cursor and cancellation", async () => {
  const calls = [];
  const api = {
    async boardStream(...args) {
      calls.push(args);
      const item = { nid: "7", title: "A &amp; B", preview: "summary", date: "" };
      return { items: [item, item], next_offset: "more" };
    },
    async tossDiscussion(...args) {
      calls.push(args);
      const from = args[2] ? 30 : 0;
      return {
        items: Array.from({ length: args[1] }, (_, i) => ({ id: String(from+i), text: "inline", written_at: "" })),
        next_offset: from ? null : "next",
      };
    },
    async globalDiscussion(...args) {
      calls.push(args);
      return { items: [], next_offset: null };
    },
  };
  function load(path, dependencies) {
    const exports = {};
    runInNewContext(ts.transpileModule(read("../src/" + path + ".ts").toString(), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText, { exports, require: key => dependencies[key] });
    return exports;
  }
  const types = load("components/discussion/types", { "../../discussionTime": load("discussionTime", {}) });
  const feed = load("components/discussion/stockDiscussionFeed", { "../../api/client": { api }, "./types": types });
  const signal = new AbortController().signal;
  const options = { limit: feed.STOCK_DISCUSSION_BATCH_SIZE, fresh: true, signal };
  const kr = await feed.fetchStockDiscussionBatch("005930", "KR", "STOCK", options);
  assert.equal(kr.items.length, 1);
  assert.equal(kr.items[0].title, "A & B");
  assert.equal(kr.items[0].hasFullBodyInline, false);
  assert.equal(kr.nextOffset, "more");
  const us = await feed.fetchStockDiscussionBatch("TEST", "US", "STOCK", options);
  assert.equal(us.items.length, 50);
  assert.equal(us.items[0].hasFullBodyInline, true);
  await feed.fetchStockDiscussionBatch("TEST", "US", "STOCK", { ...options, source: "naver" });
  assert.deepEqual(calls, [
    ["005930", 50, null, true, signal],
    ["TEST", 30, null, signal],
    ["TEST", 20, "next", signal],
    ["TEST", 50, null, "foreignStock", signal],
  ]);
});
