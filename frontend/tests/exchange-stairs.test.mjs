import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const read = name => readFileSync(new URL('../src/exchange/' + name, import.meta.url), 'utf8');
const layout = JSON.parse(read('layout.json'));
const api = {};
vm.runInNewContext(ts.transpileModule(read('floorWalk.ts'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports: api, require: () => ({ default: layout }) });
const { surfaceAt, moveWalker, angleOf } = api;
const rad = Math.PI / 180;
const point = (r, t, y) => ({ x: r * Math.sin(t*rad), z: r * Math.cos(t*rad), y });

test('first flight has continuous support across the padded ground obstacle', () => {
  for (const r of [19.03, 19.5, 19.97]) {
    let height = 0;
    for (let i = 0; i <= 2000; i++) {
      const t = 353 - i / 1000;
      const p = point(r, t, height);
      const next = surfaceAt(p.x, p.z, height);
      assert.ok(next !== null && next >= height && next - height < .001, String(t));
      height = next;
    }
    assert.ok(height > .2);
  }
});

test('all flights can be walked both ways without steering at the rail', () => {
  for (const f of layout.walk.flights) for (const up of [true, false]) {
    const start = up ? f.aFrom : f.aTo;
    const end = up ? f.aTo : f.aFrom;
    const dir = Math.sign(end-start);
    for (const [fps, speed] of [[30, 5.2], [60, 3], [120, 3], [144, .55]]) {
      for (const offset of [-.37, 0, .37]) {
        const p = point((f.r0+f.r1)/2 + offset, start-dir*1.2, up ? f.y0 : f.y1);
        const step = speed * Math.min(.033, 1/fps);
        const dx = step*dir*Math.cos(start*rad), dz = -step*dir*Math.sin(start*rad);
        const label = JSON.stringify({start,end,up,speed,fps,offset});
        for (let k = 0; k*step < 12 && dir*(angleOf(p.x,p.z)-end)<.6; k++) {
          const oldY = p.y;
          moveWalker(p, dx, dz, [0,0]);
          const rise = (p.y-oldY)*(up ? 1 : -1);
          assert.ok(rise >= -1e-6 && rise < .15, label);
        }
        assert.ok(dir*(angleOf(p.x,p.z)-end) >= .6, label);
        assert.equal(p.y, up ? f.y1 : f.y0, label);
      }
    }
  }
});

test('walking the switchbacks, gallery exits and back down keeps the correct floor', () => {
  const p = point(19.5, 354.5, 0);
  function follow(r, t, y) {
    const to = point(r,t,y);
    const n = Math.ceil(Math.hypot(to.x-p.x,to.z-p.z)/.03);
    for (let i=n; i>0; --i) moveWalker(p,(to.x-p.x)/i,(to.z-p.z)/i,[0,0]);
    assert.ok(Math.hypot(to.x-p.x,to.z-p.z,to.y-p.y)<.001, JSON.stringify({p,to}));
  }
  const path = [
    [19.5,325,5], [23,325,5], [20.8,325,5], [20.8,355,9.5],
    [23,355,9.5], [19.5,355,9.5], [19.5,325,14], [23,325,14],
  ];
  for (const stop of path) follow(...stop);
  for (const stop of path.slice(0,-1).reverse()) follow(...stop);
  follow(19.5,354.5,0);
});

test('rails, low headroom, overhead passages and lift shafts remain separate', () => {
  const p = point(19.5,340,2.5);
  const out = point(.08,340,0);
  for (let i=0; i<40; i++) moveWalker(p,out.x,out.z,[0,0]);
  assert.ok(Math.hypot(p.x,p.z) <= 19.981);
  assert.ok(Math.abs(p.y-2.5) < 1e-6);
  for (const [t, expected] of [[347,null],[333,0]]) {
    const q = point(19.5,t,0);
    assert.equal(surfaceAt(q.x,q.z,0), expected);
  }
  const e = layout.elevators[0];
  assert.equal(surfaceAt(e.x,e.z,0,[5,0]), null);
  assert.equal(surfaceAt(e.x,e.z,5,[5,0]), 5);
  assert.equal(surfaceAt(e.x,e.z,0,[0,0]), 0);
});
