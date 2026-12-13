// node --experimental-transform-types --test scripts/test-droplets.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { Vector3 } from "three";
import { Droplets, Skin } from "../src/components/bubble/droplets.ts";

function drop(x, vx, r = 70) {
  return {
    p: new Vector3(x, 0, 0), v: new Vector3(vx, 0, 0), impact: new Vector3(1, 0, 0),
    seed: 2, r, targetR:r, skin:new Skin(), wobble:0, age:3
  };
}

test("a head-on hit compresses both drops, rebounds and decays", () => {
  let hits = 0;
  const fluid = new Droplets(() => { hits++; });
  const pair = [drop(-70, 110), drop(70, -110)];
  fluid.advance(pair, 1/60, null);
  assert.equal(hits, 1);
  assert.ok(pair[0].v.x > 0 && pair[1].v.x < 0, "the drops yield before reversing");
  assert.ok(pair[0].impact.dot(pair[1].impact) < -.99);
  for (let i = 0; i < 6; i++) fluid.advance(pair, 1/60, null);
  assert.equal(hits, 1);
  assert.ok(pair[0].v.x < 0 && pair[1].v.x > 0);
  for (const o of pair) {
    const m = o.skin.strain.elements;
    assert.ok(m[0] < -.1 && m[4] > .05 && m[8] > .05);
    assert.ok(Math.abs(m[0] + m[4] + m[8]) < 1e-8);
  }
  for (let i = 0; i < 10; i++) fluid.advance(pair, 1/60, null);
  assert.ok(pair.every(o => o.skin.strain.elements[0] > .03));
  for (let i = 0; i < 55; i++) fluid.advance(pair, 1/60, null);
  assert.ok(pair.every(o => o.skin.strain.elements.every(v => Math.abs(v) < .01)));
});

test("smaller drop takes the larger impulse", () => {
  const fluid = new Droplets();
  const pair = [drop(-100, 85, 100), drop(50, -85, 50)];
  for (let i = 0; i < 7; i++) fluid.advance(pair, 1/60, null);
  assert.ok(pair[1].v.x > 120 && pair[0].v.x > 0);
  assert.ok(pair[1].skin.strain.elements[0] < pair[0].skin.strain.elements[0]);
});

test("wall impact emits a single splash and rebounds after compression", () => {
  let hits = 0;
  const fluid = new Droplets((_, n, energy, wall) => {
    hits++;
    assert.ok(wall && n.x === 1 && energy > .5);
  });
  const wall = drop(630, 120);
  for (let i = 0; i < 4; i++) fluid.advance([wall], 1/60, null);
  assert.ok(wall.skin.pads[0].w > .05);
  for (let i = 0; i < 8; i++) fluid.advance([wall], 1/60, null);
  assert.ok(wall.v.x < 0 && wall.p.x < 630);
  assert.equal(hits, 1);
});

test("two sustained corner contacts do not pump energy or repeat the splash", () => {
  let hits = 0;
  const fluid = new Droplets(() => hits++);
  const o = drop(620, 360);
  o.p.y = 370;
  o.v.y = 360;
  fluid.held = o;
  fluid.target.set(9000, 2000, 0);
  for (let i = 0; i < 300; i++) fluid.advance([o], 1/60, null);
  assert.equal(hits, 1);
  assert.equal(o.skin.pads.filter(p => p.w > .05).length, 2);
  assert.ok(o.skin.strain.elements.every(v => Math.abs(v) < .24));
  fluid.held = null;
  for (let i = 0; i < 12; i++) fluid.advance([o], 1/60, null);
  assert.ok(o.v.x < 0 && o.v.y < 0);
});

test("off-axis collisions transfer momentum along the contact normal", () => {
  const fluid = new Droplets();
  const pair = [drop(-54, 210), drop(54, -210)];
  pair[0].p.y = -43;
  pair[1].p.y = 43;
  for (let i = 0; i < 6; i++) fluid.advance(pair, 1/60, null);
  assert.ok(pair[0].v.y < -55 && pair[1].v.y > 55);
  assert.ok(pair[0].skin.strain.elements[1] < -.04);
});

test("simulation is independent of display refresh rate and handles coincident centres", () => {
  function at(fps) {
    const fluid = new Droplets();
    const pair = [drop(0,0),drop(0,0)];
    for (let i=0;i<fps*3;i++) fluid.advance(pair,1/fps,null);
    assert.ok(pair[0].p.distanceTo(pair[1].p) >= 139.99);
    return pair[0].p;
  }
  assert.ok(at(30).distanceTo(at(120)) < 1e-6);
});

test("a pulled surface trails, overshoots once released, and settles", () => {
  const skin = new Skin();
  for (let i = 0; i < 40; i++) skin.stretch(1/120, new Vector3(100, 0, 0), 60);
  assert.ok(skin.pull.x > .15 && skin.pull.x < .22);
  for (let i = 0; i < 20; i++) skin.stretch(1/120, null, 60);
  assert.ok(skin.pull.x < -.04);
  for (let i = 0; i < 120; i++) skin.stretch(1/120, null, 60);
  assert.ok(skin.pull.length() < .002);
});
