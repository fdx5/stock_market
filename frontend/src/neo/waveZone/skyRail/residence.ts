import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { buildGalleryArcade } from "../galleryArchitecture";
import type { Vec3Tuple } from "../luxurySuite";
import { buildObservatory } from "../observatory";
import { floorScale, heightScale, westRadius, westSpring } from "../roomDimensions";
import { airGlsl } from "./air";
import { buildEstateTrees } from "./forest";
import { Builder, builtMaterial, surfaceGlsl, surfaceUniforms, type Finish, type Skins } from "./surface";

/** The Wave Zone grand cliffside estate and the futuristic Aether Sky Terminal.
 * Preserves the real interior lounge & observatory while sculpting a monumental multi-tier
 * cliffside luxury residence, landscaped estate terraces, panoramic skybridge, and
 * aerospace gull-wing departure terminal. */
const ground = 15;
const toWorld = new THREE.Matrix4().makeScale(floorScale, heightScale, floorScale).setPosition(0, ground, 0);

// Photographed CC0 PBR scans (facade.py): 0=limestone/travertine, 1=dark veined marble, 2=walnut, 3=metal plate, 4=architectural concrete
const travertine: Finish = { color: [.99, .97, .94], rough: .54, metal: 0, skin: 0, size: 3.0 };
const calacatta: Finish = { color: [1.14, 1.12, 1.08], rough: .16, metal: 0, skin: 0, size: 3.2 };
const marble: Finish = { color: [1.06, 1.03, .99], rough: .15, metal: 0, skin: 1, size: 4.0 };
const darkMarble: Finish = { color: [.42, .45, .50], rough: .12, metal: .04, skin: 1, size: 4.4 };
const bronze: Finish = { color: [3.2, 2.15, 1.32], rough: .26, metal: .92, skin: 3, size: 1.6 };
const champagne: Finish = { color: [3.4, 2.55, 1.72], rough: .22, metal: .94, skin: 3, size: 1.5 };
const obsidian: Finish = { color: [.16, .18, .22], rough: .24, metal: .84, skin: 3, size: 1.8 };
const titanium: Finish = { color: [.82, .86, .92], rough: .22, metal: .78, skin: 3, size: 2.2 };
const walnut: Finish = { color: [1.12, .58, .30], rough: .42, metal: 0, skin: 2, size: 1.15 };
const basalt: Finish = { color: [.36, .39, .44], rough: .74, metal: 0, skin: 4, size: 3.1 };
const linen: Finish = { color: [.72, .66, .58], rough: .92, metal: 0 };
const seam: Finish = { color: [1.65, 1.18, .86], rough: .34, metal: .82, skin: 3, size: 2.2 };
const slab: Finish = { color: [.90, .94, .98], rough: .18, metal: 0, skin: 1, size: 6.0 };
const pearl: Finish = { color: [.76, .79, .84], rough: .24, metal: .42 };

// Emissive architectural lights
const warm: Finish = { color: [1, .64, .34], rough: .9, metal: 0, glow: 2.8 };
const warmSoft: Finish = { color: [1, .66, .38], rough: .9, metal: 0, glow: 1.4 };
const amber: Finish = { color: [1, .52, .20], rough: .9, metal: 0, glow: 2.2 };
const fireGlow: Finish = { color: [1, .44, .12], rough: .9, metal: 0, glow: 4.4 };
const opal: Finish = { color: [.98, .85, .68], rough: .9, metal: 0, glow: 1.7 };
const cyan: Finish = { color: [.12, .86, 1], rough: .9, metal: 0, glow: 2.1 };
const cyanBright: Finish = { color: [.28, .92, 1], rough: .9, metal: 0, glow: 3.4 };

/** Sweeps an architectural rectangular/beveled rib along a 3D point curve. */
function sweptRib(pts: THREE.Vector3[], hw: number, hh: number) {
  const pos: number[] = [], idx: number[] = [];
  const fwd = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3(), ref = new THREE.Vector3(0, 0, 1);
  const profile: [number, number][] = [[-hw, -hh * .6], [-hw * .75, hh], [hw * .75, hh], [hw, -hh * .6], [hw * .55, -hh], [-hw * .55, -hh]];
  const m = profile.length;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    fwd.copy(b).sub(a).normalize();
    ref.set(Math.abs(fwd.z) > .92 ? 1 : 0, 0, Math.abs(fwd.z) > .92 ? 0 : 1);
    side.crossVectors(fwd, ref).normalize();
    up.crossVectors(side, fwd).normalize();
    for (const [px, py] of profile) {
      pos.push(pts[i].x + side.x * px + up.x * py, pts[i].y + side.y * px + up.y * py, pts[i].z + side.z * px + up.z * py);
    }
    if (i > 0) {
      const k = i * m, prev = (i - 1) * m;
      for (let e = 0; e < m; e++) {
        const e2 = (e + 1) % m;
        idx.push(prev + e, k + e, prev + e2, prev + e2, k + e, k + e2);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  const flat = g.toNonIndexed();
  g.dispose();
  flat.computeVertexNormals();
  return flat;
}

export function buildResidence(scene: THREE.Scene, mobile: boolean, skins?: Skins) {
  const b = new Builder(), panes: THREE.BufferGeometry[] = [];
  const place = (pos: Vec3Tuple, rot: Vec3Tuple = [0, 0, 0]) =>
    toWorld.clone().multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...rot)).setPosition(...pos));
  const add = (f: Finish, g: THREE.BufferGeometry, pos: Vec3Tuple = [0, 0, 0], rot?: Vec3Tuple) => { b.add(g, f, place(pos, rot)); };
  const pane = (g: THREE.BufferGeometry, pos: Vec3Tuple, rot?: Vec3Tuple) => { g.applyMatrix4(place(pos, rot)); panes.push(g); };
  const box = (f: Finish, pos: Vec3Tuple, size: Vec3Tuple, radius = 0, rot?: Vec3Tuple) =>
    add(f, radius > .02 && !mobile ? new RoundedBoxGeometry(...size, 2, Math.min(radius, Math.min(...size) * .45)) : new THREE.BoxGeometry(...size), pos, rot);
  const cylinder = (f: Finish, pos: Vec3Tuple, top: number, base: number, h: number, sides = 20, rot?: Vec3Tuple) =>
    add(f, new THREE.CylinderGeometry(top, base, h, sides), pos, rot);

  // =========================================================================
  // 1. THE WEST OBSERVATORY (faithful to interior Wave Zone room)
  // =========================================================================
  const keys = { stone: travertine, marble, bronze, wood: walnut, light: opal, quartz: { ...marble, color: [.30, .42, .44] } as Finish, art: { color: [.16, .30, .38], rough: .5, metal: 0, glow: .5 } as Finish, linen, amber };
  const finishes = new Map<THREE.Material, Finish>(), stand = Object.fromEntries([...Object.keys(keys), "glass"].map(k => { const m = new THREE.MeshBasicMaterial(); if (k !== "glass") finishes.set(m, keys[k as keyof typeof keys]); return [k, m]; })) as unknown as Record<keyof typeof keys | "glass", THREE.Material>;
  const drawing = {
    add: (m: THREE.Material, g: THREE.BufferGeometry, pos: Vec3Tuple, rot?: Vec3Tuple) => { const f = finishes.get(m); if (f) add(f, g, pos, rot); else pane(g, pos, rot); },
    box: (m: THREE.Material, pos: Vec3Tuple, size: Vec3Tuple, _radius?: number, rot?: Vec3Tuple) => box(finishes.get(m) ?? bronze, pos, size, 0, rot),
    cylinder: (m: THREE.Material, pos: Vec3Tuple, top: number, base: number, h: number, sides?: number, rot?: Vec3Tuple) => cylinder(finishes.get(m) ?? bronze, pos, top, base, h, sides ? Math.min(sides, 16) : 12, rot),
  };
  buildObservatory(drawing, stand);

  // Sculptural exterior crown & cornice wrapping the west observatory vault so it integrates like a bespoke museum wing
  for (const s of [-1, 1]) {
    box(champagne, [-20.5, 4.92, s * 6.08], [21.0, .14, .22]);
    box(warmSoft, [-20.5, 4.78, s * 6.04], [20.6, .035, .04]);
  }
  // Curved bronze crown collar around the west observatory nose
  const westCrown: THREE.Vector3[] = [];
  for (let i = 0; i <= 24; i++) {
    const a = -Math.PI / 2 - Math.PI * i / 24;
    westCrown.push(new THREE.Vector3(westSpring + (westRadius + .22) * Math.cos(a), 4.92, 6.18 * Math.sin(a)));
  }
  add(champagne, sweptRib(westCrown, .16, .18));

  // =========================================================================
  // 2. THE GRAND MAIN LOUNGE & ARCHITECTURAL FACADES
  // =========================================================================
  const top = 12.67;
  // Main structural floor slab
  box(slab, [0, -.16, 0], [21.6, .34, 13.4]);

  // Dramatic multi-tier cantilevered grand roof canopy (overhanging 3.4m beyond the glass!)
  box(walnut, [-.4, top + .10, -.5], [24.8, .22, 16.4]);                       // Deep slatted warm walnut soffit
  for (let i = -9; i <= 9; i++) box(obsidian, [i * 1.28 - .4, top + .01, -.5], [.08, .08, 16.2]); // Recessed soffit shadow ribs
  box(calacatta, [-.4, top + .54, -.6], [26.2, .62, 17.6], .08);               // Sculpted floating Calacatta fascia
  box(champagne, [-.4, top + .24, -.6], [26.35, .10, 17.75]);                  // Brushed champagne bronze drip reveal
  box(obsidian, [-.4, top + .88, -.6], [25.4, .12, 16.8]);                     // Dark architectural parapet reveal
  // Perimeter warm indirect roof cove lights
  box(warm, [-.4, top + .03, -8.35], [24.6, .04, .06]);
  box(warm, [-.4, top + .03, 7.35], [24.6, .04, .06]);
  for (const s of [-1, 1]) box(warm, [s * 12.6 - .4, top + .03, -.5], [.06, .04, 15.6]);

  // Sea-facing grand panoramic glazing with deep sculptural champagne-bronze structural mullions & fins
  for (let i = 0; i <= 8; i++) {
    const x = -10 + 2.5 * i;
    box(obsidian, [x, top / 2, -6.06], [.12, top, .30]);
    box(champagne, [x, top / 2, -6.24], [.075, top, .08]);
  }
  for (const y of [.05, 4.22, 8.45, top - .06]) box(champagne, [0, y, -6.10], [20.2, .085, .20]);
  for (let i = 0; i < 8; i++) for (let k = 0; k < 3; k++) pane(new THREE.PlaneGeometry(2.42, 4.15), [-8.75 + 2.5 * i, 2.13 + 4.22 * k, -6.05], [0, Math.PI, 0]);

  // Monumental corner sculptural travertine & dark-marble structural blade piers (flanking the glass lantern)
  for (const s of [-1, 1]) {
    box(travertine, [s * 10.72, top / 2 - .3, -1.1], [1.18, top + .9, 14.2], .05);
    box(darkMarble, [s * 10.72, top / 2 - .3, -8.35], [1.26, top + .7, .42], .04); // Bold seaward dark marble blade reveal
    box(champagne, [s * 11.34, top / 2 - .3, -8.35], [.08, top + .7, .46]);
    box(warm, [s * 10.72, .05, -8.62], [1.05, .04, .04]);
  }

  // ---- EAST ARRIVAL FACADE (viewed up close from the departure terminal at t=0!) ----
  // Replaces the old plain beige wall with a dramatic luxury glass-and-travertine colonnade gallery!
  box(darkMarble, [11.32, 1.4, -1.1], [.28, 2.8, 13.8]);
  for (let i = 0; i < 6; i++) {
    const z = -6.8 + i * 2.32;
    // Sculptural projecting travertine architectural fins with champagne bronze edge caps
    box(travertine, [11.65, top / 2, z], [.88, top + .2, .42], .03);
    box(champagne, [12.11, top / 2, z], [.06, top + .2, .30]);
    if (i < 5) {
      const midZ = z + 1.16;
      // Warm backlit recessed double-height glass gallery bays with bronze mullions
      box({ color: [.95, .62, .34], rough: .85, metal: 0, glow: .52 }, [11.24, 6.7, midZ], [.08, 9.6, 1.84]);
      pane(new THREE.PlaneGeometry(1.86, 9.8).rotateY(Math.PI / 2), [11.42, 6.7, midZ]);
      for (const y of [3.5, 6.8, 10.0]) box(champagne, [11.44, y, midZ], [.08, .06, 1.92]);
      box(warm, [11.38, 1.85, midZ], [.05, .04, 1.78]);
      box(warm, [11.38, 11.55, midZ], [.05, .04, 1.78]);
    }
  }
  // Grand cantilevered east arrival portico framing the skybridge threshold
  box(calacatta, [12.4, 3.65, -1.1], [2.4, .28, 5.4], .04);
  box(walnut, [12.3, 3.46, -1.1], [2.2, .10, 5.1]);
  box(champagne, [13.58, 3.65, -1.1], [.08, .32, 5.45]);
  box(warm, [13.3, 3.38, -1.1], [.04, .03, 4.9]);

  // West upper blade: standing-seam architectural bronze louver facade
  for (let i = 0; i < 18; i++) box(seam, [-11.34, 9.9, -6.2 + i * .74], [.14, 5.6, .06]);
  box(champagne, [-11.36, 7.05, -.2], [.18, .12, 13.6]);

  // South grand arched loggia facade (deep sculptural pilasters, arches, and warm glowing recesses)
  box(travertine, [0, top / 2, 6.38], [21.6, top + .3, .55]);
  for (let i = 0; i <= 6; i++) {
    const px = (i - 3) * 3.3;
    box(travertine, [px, top / 2, 6.86], [.52, top + .1, .58], .03);
    box(champagne, [px, 9.2, 7.16], [.56, .10, .06]);
    box(champagne, [px, 1.2, 7.16], [.56, .10, .06]);
  }
  for (let i = 0; i < 6; i++) {
    const x = (i - 2.5) * 3.3, a = new THREE.Shape();
    a.moveTo(-1.14, 0); a.lineTo(-1.14, 7.6); a.absarc(0, 7.6, 1.14, Math.PI, 0, true); a.lineTo(1.14, 0); a.closePath();
    add({ color: [.98, .60, .30], rough: .88, metal: 0, glow: .74 }, new THREE.ShapeGeometry(a, 24), [x, 1.2, 6.68]);
    pane(new THREE.ShapeGeometry(a, 24), [x, 1.2, 6.76]);
    const pts = [new THREE.Vector3(-1.18, 0, 0), new THREE.Vector3(-1.18, 4, 0), new THREE.Vector3(-1.18, 7.6, 0), ...Array.from({ length: 13 }, (_, k) => new THREE.Vector3(-1.18 * Math.cos((k + 1) / 14 * Math.PI), 7.6 + 1.18 * Math.sin((k + 1) / 14 * Math.PI), 0)), new THREE.Vector3(1.18, 7.6, 0), new THREE.Vector3(1.18, 4, 0), new THREE.Vector3(1.18, 0, 0)];
    add(champagne, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, "centripetal"), 48, .085, 6), [x, 1.2, 6.78]);
    for (const dx of [-.38, .38]) box(obsidian, [x + dx, 5.2, 6.76], [.04, 8.0, .06]);
    for (const y of [2.6, 4.6, 6.6]) box(obsidian, [x, 1.2 + y - .6, 6.76], [2.25, .04, .06]);
  }

  // ---- INTERIOR SHOWING THROUGH THE MAIN LOUNGE GLASS (preserved & enriched) ----
  box(walnut, [0, 1.63, 5.9], [20, 3.22, .10]); box(marble, [0, 4.36, 5.88], [20, 2.1, .12]); box(travertine, [0, 9.1, 5.98], [20, 7.2, .08]);
  box(walnut, [9.9, 1.63, 0], [.10, 3.22, 12]); box(marble, [9.9, 4.36, 0], [.10, 2.1, 12]); box(travertine, [9.95, 9.1, 0], [.08, 7.2, 12]);
  box(travertine, [0, 6.44, 4.8], [20.1, .23, 2.45]); box(warm, [0, 6.31, 3.62], [20, .025, .045]);
  box(travertine, [8.65, 3.66, .95], [2.64, .33, 9.7]); box(warm, [7.30, 3.5, .95], [.03, .025, 9.6]);
  buildGalleryArcade({ add: (m, g, pos, rot) => add(m === stand.wood ? walnut : travertine, g, pos, rot), box: (m, pos, size, _r, rot) => box(m === stand.wood ? walnut : travertine, pos, size, 0, rot) }, stand.stone, stand.wood);
  box(travertine, [0, top - .06, 0], [20, .10, 12]);
  for (let i = 0; i < 5; i++) { box(walnut, [0, top - .22, -4.8 + i * 2.4], [20, .24, .16]); box(amber, [0, top - .35, -4.8 + i * 2.4], [19.6, .025, .045]); }
  for (const x of [-9.35, 9.35]) for (let i = 0; i < 9; i++) box(linen, [x + (i - 4) * .12, 5.4, -5.7 + (i % 2) * .09], [.10, 10.6, .12], .04);
  for (let k = 0; k < 4; k++) {
    const pts = Array.from({ length: 72 }, (_, i) => { const t = i / 72 * Math.PI * 2, q = 1 + Math.sin(t) ** 2, w = 3.5 - k * .42; return new THREE.Vector3(w * Math.cos(t) / q, Math.sin(t * 2 + k) * .42 - k * .62, w * 1.15 * Math.sin(t) * Math.cos(t) / q); });
    add({ ...warm, glow: 4.0 }, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 110, .036, 6, true), [0, 9.2, -.4], [0, k * .34, 0]);
  }
  for (const [x, z, w, d, yaw] of [[-2.6, .6, 3.6, 1.05, 0], [1.9, -.5, 1.05, 2.5, 0], [4.9, 1.4, 1.2, 1.1, .5], [-6.8, -1.2, 1.2, 1.1, -.5]]) {
    box(linen, [x, .36, z], [w, .42, d], .12, [0, yaw, 0]); box(linen, [x, .72, z + d * .42], [w, .50, .26], .10, [0, yaw, 0]);
  }
  cylinder(marble, [-2.3, .34, -1.3], .95, .85, .16, 40); cylinder(bronze, [-2.3, .16, -1.3], .4, .5, .3, 24);

  // =========================================================================
  // 3. UPPER PENTHOUSE BELVEDERE PAVILION & SKY GARDEN CROWN (Iconic Two-Tier Silhouette!)
  // =========================================================================
  const pFloor = top + .96, pH = 4.65, pTop = pFloor + pH;
  // Rooftop Calacatta terrace deck & parapet glass wind-screens
  box(calacatta, [-.4, pFloor - .10, -.4], [24.2, .20, 15.2], .04);
  // Recessed glass penthouse salon on center-west roof
  box(darkMarble, [-3.0, pFloor + pH / 2, 3.4], [15.2, pH, .48]);            // Sculptural rear feature wall
  box(walnut, [-3.0, pFloor + pH / 2, 3.05], [14.6, pH - .3, .16]);          // Warm backlit walnut interior wall
  box(warmSoft, [-3.0, pFloor + .45, 2.94], [14.0, .06, .06]);
  box(travertine, [-10.7, pFloor + pH / 2, .2], [.72, pH + .2, 7.2], .04);   // West wing pier
  box(travertine, [4.7, pFloor + pH / 2, .2], [.72, pH + .2, 7.2], .04);     // East wing pier
  // Penthouse interior warm golden floating ceiling ring & glowing hearth
  add({ ...warm, glow: 3.6 }, new THREE.TorusGeometry(2.1, .055, 8, 56).rotateX(Math.PI / 2), [-3.0, pTop - .55, -.2]);
  add({ ...warm, glow: 3.2 }, new THREE.TorusGeometry(1.15, .04, 8, 44).rotateX(Math.PI / 2), [-3.0, pTop - .82, -.2]);
  box(darkMarble, [-3.0, pFloor + .55, 2.45], [3.6, 1.1, .70], .04);
  box(fireGlow, [-3.0, pFloor + 1.18, 2.45], [2.4, .22, .22]);
  // Penthouse panoramic mullions & glazing (north + east + west faces)
  for (let i = 0; i <= 6; i++) {
    const x = -10.2 + i * 2.42;
    box(obsidian, [x, pFloor + pH / 2, -3.25], [.10, pH, .22]);
    box(champagne, [x, pFloor + pH / 2, -3.38], [.05, pH, .06]);
  }
  pane(new THREE.PlaneGeometry(14.5, pH - .15), [-2.95, pFloor + pH / 2, -3.25], [0, Math.PI, 0]);
  pane(new THREE.PlaneGeometry(6.4, pH - .15).rotateY(Math.PI / 2), [4.55, pFloor + pH / 2, 0]);
  // Sculpted aerodynamic knife-edge floating Penthouse Wing Roof!
  box(walnut, [-2.6, pTop + .10, -.1], [19.4, .18, 10.6]);
  box(calacatta, [-2.6, pTop + .44, -.2], [21.2, .44, 11.8], .07);
  box(champagne, [-2.6, pTop + .21, -.2], [21.35, .08, 11.95]);
  box(warm, [-2.6, pTop + .02, -5.4], [19.2, .035, .05]);
  box(warm, [-2.6, pTop + .02, 5.1], [19.2, .035, .05]);
  // Sleek illuminated rooftop sky-lounge on the east roof deck (x = 5.5 .. 11.0)
  cylinder(darkMarble, [7.8, pFloor + .12, -1.8], 2.5, 2.65, .26, 48);
  cylinder(cyan, [7.8, pFloor + .27, -1.8], 2.38, 2.38, .03, 48);
  cylinder(calacatta, [7.8, pFloor + .28, -1.8], 2.22, 2.22, .05, 48);
  cylinder(darkMarble, [7.8, pFloor + .52, -1.8], .78, .66, .48, 32);
  cylinder(fireGlow, [7.8, pFloor + .79, -1.8], .46, .52, .12, 24);
  // Frameless glass roof parapet around the sea-facing penthouse terrace
  for (let i = 0; i <= 11; i++) {
    const x = -11.4 + i * 2.08;
    box(champagne, [x, pFloor + .58, -7.75], [.035, 1.15, .035]);
    if (i < 11) pane(new THREE.PlaneGeometry(2.02, 1.05), [x + 1.04, pFloor + .56, -7.75]);
  }
  box(champagne, [-.4, pFloor + 1.16, -7.75], [23.0, .04, .06]);

  // =========================================================================
  // 4. MONUMENTAL GROUNDED CLIFF PLINTH, COLONNADE, DUAL INFINITY POOL & TERRACES
  // =========================================================================
  // Deep anchored basalt cliff foundation plunging solidly down into rock & surf (no floating gaps!)
  box(basalt, [-11.5, -13.5, -1.6], [49.0, 26.2, 18.8], .08);
  // Sculpted cantilevered upper stone promenade deck
  box(calacatta, [-11.5, -.34, -8.0], [50.2, .48, 5.8], .06);
  box(champagne, [-11.5, -.58, -10.92], [50.3, .08, .12]);
  box(warm, [-11.5, -.64, -10.65], [49.4, .035, .045]);

  // Monumental lower luxury cliffside gallery & illuminated sea-spa colonnade beneath the promenade
  box(darkMarble, [-11.5, -2.55, -10.35], [49.4, 3.9, .75], .04);
  for (let i = 0; i <= 8; i++) {
    const px = -35.0 + i * 5.9;
    // Sculpted battered travertine & dark-marble buttress piers anchored solidly into the cliff rock
    box(darkMarble, [px, -7.8, -10.48], [1.65, 14.4, 1.85], .05);
    box(travertine, [px, -3.6, -10.72], [1.28, 6.4, 1.45], .04);
    box(champagne, [px, -3.6, -11.46], [.10, 6.2, .08]);
    if (i < 8) {
      const mx = px + 2.95;
      // Recessed warm-lit luxury cliffside spa & boathouse glass bays between stone buttresses!
      box({ color: [1.0, .62, .32], rough: .88, metal: 0, glow: .52 }, [mx, -3.15, -10.20], [4.15, 3.4, .12]);
      pane(new THREE.PlaneGeometry(4.25, 3.55), [mx, -3.15, -10.34], [0, Math.PI, 0]);
      box(champagne, [mx, -1.35, -10.40], [4.4, .08, .18]);
      box(champagne, [mx, -4.95, -10.40], [4.4, .10, .24]);
      box(warm, [mx, -1.44, -10.36], [4.1, .035, .05]);
      // Vertical architectural bronze mullions inside each lower gallery bay
      for (const dx of [-1.05, 1.05]) box(obsidian, [mx + dx, -3.15, -10.36], [.07, 3.5, .10]);
      // Stepped sculpted dark-basalt rock foundation apron below the spa gallery
      box(basalt, [mx, -8.2, -10.55], [4.6, 6.2, 1.15]);
    }
  }

  // Dual-level sculptural Infinity Pool & Knife-Edge Waterfall Terrace (solidly cantilevered on stone corbels!)
  const poolW = 16.4;
  box(darkMarble, [0, -.12, -8.45], [poolW + .9, .36, 3.05], .04);
  box({ color: [.018, .44, .54], rough: .03, metal: .08, glow: .62 }, [0, .06, -8.55], [poolW, .06, 2.55]);
  box(cyanBright, [0, -.02, -7.30], [poolW - .2, .035, .04]);
  box(cyanBright, [0, .02, -9.80], [poolW - .2, .03, .04]);
  // Lower reflecting catch-basin deck firmly supported by monumental stone piers & sculptural fascia
  box(darkMarble, [0, -2.18, -11.35], [poolW + 2.4, .68, 2.25], .04);
  box(calacatta, [0, -1.80, -11.42], [poolW + 2.5, .14, 2.32], .03);
  box({ color: [.016, .38, .48], rough: .04, metal: .05, glow: .45 }, [0, -1.70, -11.45], [poolW + 1.4, .05, 1.5]);
  box(cyan, [0, -1.66, -12.46], [poolW + 1.8, .03, .04]);
  for (const cx of [-7.4, -2.5, 2.5, 7.4]) {
    box(darkMarble, [cx, -6.2, -11.45], [1.15, 8.2, 1.45], .04);
    box(champagne, [cx, -4.2, -12.20], [.09, 4.4, .08]);
  }

  // West Sunken Coastal Fire-Lounge, Pergola Wing & Glass Balustrades
  // Sleek walnut & champagne-bronze architectural pergola extending seaward on the west terrace
  for (const x of [-33.5, -27.5, -21.5, -15.5]) {
    box(obsidian, [x, 2.35, -10.1], [.22, 4.9, .22]);
    box(champagne, [x, 2.35, -10.22], [.06, 4.9, .05]);
  }
  box(champagne, [-24.5, 4.82, -10.1], [18.8, .18, .28]);
  for (let i = 0; i < 19; i++) box(walnut, [-33.5 + i * 1.0, 4.80, -8.2], [.14, .22, 4.1]);
  box(warm, [-24.5, 4.68, -9.9], [18.2, .03, .04]);

  // Sculptural coastal fire-bowls & architectural lanterns along the promenade
  for (const x of [-31.5, -25.5, -19.5, -13.5, 10.2]) {
    cylinder(darkMarble, [x, .24, -9.7], .52, .34, .48, 24);
    cylinder(champagne, [x, .50, -9.7], .54, .54, .04, 24);
    cylinder(fireGlow, [x, .56, -9.7], .34, .38, .10, 20);
  }
  // Frameless glass terrace balustrades along the promenade edges (leaving the pool weir open)
  for (let i = 0; i < 19; i++) {
    const x = -35.2 + i * 2.55;
    if (Math.abs(x) < 8.6) continue;
    box(champagne, [x, .44, -10.75], [.035, 1.06, .035]);
    if (x + 2.55 < 12.6 && (Math.abs(x + 1.28) >= 8.6)) pane(new THREE.PlaneGeometry(2.48, .98), [x + 1.27, .42, -10.75]);
  }
  for (let i = 0; i < 14; i++) cylinder(warm, [-34 + i * 3.8, -.08, -6.55], .06, .06, .03, 12);

  // =========================================================================
  // 5. REAL ALPHA-TESTED ARCHITECTURAL ESTATE LANDSCAPING (Real Branching Pines, Planters & Boulders)
  // =========================================================================
  const estateTreeSpots: { x: number; y: number; z: number; h: number }[] = [];
  const plantTree = (x: number, y: number, z: number, h: number) => {
    const w = new THREE.Vector3(x, y, z).applyMatrix4(toWorld);
    estateTreeSpots.push({ x: w.x, y: w.y, z: w.z, h: h * heightScale });
    cylinder(warmSoft, [x + .25, y + .04, z + .22], .14, .18, .05, 10);
  };
  // Rooftop sky-garden planter beds & sculpted bonsai pines
  box(darkMarble, [-10.8, pFloor + .36, -5.4], [3.6, .72, 2.2], .04);
  box(darkMarble, [8.6, pFloor + .36, 3.8], [4.2, .72, 2.8], .04);
  plantTree(-10.6, pFloor + .72, -5.4, 3.4);
  plantTree(8.8, pFloor + .72, 3.6, 4.1);
  plantTree(7.2, pFloor + .72, 4.4, 2.7);

  // West cliffside sculptural grove & terraced stone planters
  box(travertine, [-36.2, .12, -4.2], [3.8, .92, 6.2], .05);
  box(travertine, [-34.0, .12, 4.6], [4.6, .92, 3.8], .05);
  plantTree(-36.0, .55, -5.2, 7.2);
  plantTree(-36.5, .55, -2.0, 5.6);
  plantTree(-34.2, .55, 4.8, 7.8);
  plantTree(-28.0, .20, 7.8, 6.5);

  // East arrival garden planters framing the mansion-to-terminal plaza
  box(darkMarble, [12.4, .22, -7.6], [2.6, .88, 3.2], .04);
  box(darkMarble, [12.4, .22, 4.6], [2.8, .88, 3.6], .04);
  plantTree(12.5, .64, -7.6, 5.9);
  plantTree(12.6, .64, 4.8, 6.7);
  const estateTrees = buildEstateTrees(scene, estateTreeSpots, mobile);
  // Sculptural coastal boulders embedded along the terrace planters
  for (const [bx, by, bz, r, s] of [[-35.0, .4, -7.8, .95, 1.3], [-14.2, .25, -9.2, .62, 1.5], [11.6, .35, -9.2, .74, 1.2], [10.4, pFloor + .35, -4.6, .55, 1.4]]) {
    const rock = new THREE.DodecahedronGeometry(r, 1);
    rock.scale(s, .62, .9);
    add(basalt, rock, [bx, by, bz], [.15, s * 2.1, .1]);
  }

  // =========================================================================
  // 6. GRAND PANORAMIC SKYBRIDGE (Mansion East Portico -> Aether Terminal Concourse)
  // =========================================================================
  const world = (f: Finish, g: THREE.BufferGeometry, m: THREE.Matrix4) => b.add(g, f, m);
  const at = (x: number, y: number, z: number, yaw = 0) => new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z);
  const bx0 = 11.4 * floorScale, bx1 = 24.4, by0 = ground + .06, by1 = 17.30, bz = -1.38;
  const bSlope = Math.atan2(by1 - by0, bx1 - bx0), bSpan = Math.hypot(bx1 - bx0, by1 - by0);
  const bMid = new THREE.Matrix4().makeRotationZ(bSlope).setPosition((bx0 + bx1) / 2, (by0 + by1) / 2, bz);

  // Structural obsidian-titanium keel & wide Calacatta marble walkway deck
  world(calacatta, new THREE.BoxGeometry(bSpan + .6, .24, 4.4), bMid.clone().multiply(at(0, -.12, 0)));
  world(obsidian, new THREE.BoxGeometry(bSpan + .4, .52, 3.1), bMid.clone().multiply(at(0, -.50, 0)));
  world(champagne, new THREE.BoxGeometry(bSpan + .6, .08, 4.52), bMid.clone().multiply(at(0, -.22, 0)));
  for (const s of [-1, 1]) {
    world(warm, new THREE.BoxGeometry(bSpan + .2, .035, .05), bMid.clone().multiply(at(0, .02, s * 1.98)));
    world(cyan, new THREE.BoxGeometry(bSpan + .2, .035, .04), bMid.clone().multiply(at(0, -.48, s * 1.56)));
    world(champagne, new THREE.BoxGeometry(bSpan + .2, .06, .06), bMid.clone().multiply(at(0, 1.02, s * 2.12)));
  }
  // Sculpted trapezoidal aerospace portal frames along the skybridge
  const bridgeRibs = 7;
  for (let i = 0; i <= bridgeRibs; i++) {
    const t = i / bridgeRibs;
    const rx = bx0 + (bx1 - bx0) * t, ry = by0 + (by1 - by0) * t;
    const archPts: THREE.Vector3[] = [];
    for (let k = 0; k <= 16; k++) {
      const a = Math.PI * k / 16;
      archPts.push(new THREE.Vector3(rx, ry + Math.sin(a) * 3.15 + .10, bz + Math.cos(a) * 2.22));
    }
    world(titanium, sweptRib(archPts, .10, .14), new THREE.Matrix4());
    const glowPts = archPts.map(p => new THREE.Vector3(p.x, p.y - .12, p.z));
    world(warmSoft, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(glowPts), 24, .022, 5), new THREE.Matrix4());
  }
  // Curved panoramic skybridge glass canopy
  const bCanopy = new THREE.CylinderGeometry(2.22, 2.22, bSpan, 36, 1, true, 0, Math.PI).rotateZ(Math.PI / 2).rotateX(-Math.PI / 2);
  bCanopy.scale(1, 1.42, 1);
  bCanopy.applyMatrix4(bMid.clone().multiply(at(0, .06, 0)));
  panes.push(bCanopy);
  // Solid sculptural pier supporting the skybridge midpoint
  world(travertine, new THREE.CylinderGeometry(.55, .95, 22, 12), at((bx0 + bx1) / 2, 5.0, bz));
  world(champagne, new THREE.CylinderGeometry(.62, .62, .25, 16), at((bx0 + bx1) / 2, 15.3, bz));

  // =========================================================================
  // 7. FUTURISTIC ULTRA-LUXURY DEPARTURE STATION ("AETHER TERMINAL")
  //    Centered along x = 34, y = 17.4, z in [-30, +30]
  // =========================================================================
  const line = 34, termLen = 60, deckY = 17.28;

  // --- A. Grounded Monumental Y-Branching Aerospace Mega-Pylons (Anchored deep at y = -18!) ---
  for (const z of [-21, 0, 21]) {
    // Central underwater/cliff foundation monolith per bay
    world(basalt, new THREE.CylinderGeometry(2.4, 3.8, 16, 12), at(line - 3.2, -9.5, z));
    world(darkMarble, new THREE.CylinderGeometry(2.6, 2.8, 1.2, 16), at(line - 3.2, -1.2, z));
    world(cyan, new THREE.TorusGeometry(2.72, .08, 6, 32).rotateX(Math.PI / 2), at(line - 3.2, -.55, z));
    // Sculpted twin sweeping Y-struts rising up to cradle the terminal deck & outer wing-canopy!
    for (const [side, tx, ty] of [[-1, line - 11.4, deckY + .2], [-1, line - 4.8, deckY - .9], [1, line + 7.2, deckY + 1.4]] as const) {
      const c = new THREE.CatmullRomCurve3([
        new THREE.Vector3(line - 3.2 + side * .9, -1.5, z),
        new THREE.Vector3(line - 3.2 + side * 3.8, 6.2, z),
        new THREE.Vector3((line - 3.2 + tx) * .5 + side * 1.4, 12.6, z),
        new THREE.Vector3(tx, ty, z),
      ]);
      world(obsidian, sweptRib(c.getPoints(18), .52, .64), new THREE.Matrix4());
      const inlay = c.getPoints(18).map(p => new THREE.Vector3(p.x, p.y, p.z + .54));
      world(champagne, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(inlay), 20, .065, 6), new THREE.Matrix4());
    }
  }

  // --- B. Opulent Curved Departure Concourse & Boarding Lounge Deck (West side of train: x = 22.8 .. 31.65) ---
  const deckShape = new THREE.Shape();
  deckShape.moveTo(31.65, -28.5);
  deckShape.bezierCurveTo(26.5, -26.5, 22.4, -15.0, 22.2, 0);
  deckShape.bezierCurveTo(22.4, 15.0, 26.5, 26.5, 31.65, 28.5);
  deckShape.lineTo(31.65, -28.5);
  deckShape.closePath();
  const deckGeo = new THREE.ExtrudeGeometry(deckShape, { depth: .42, bevelEnabled: true, bevelThickness: .08, bevelSize: .08, bevelSegments: 2, curveSegments: 36 });
  deckGeo.rotateX(Math.PI / 2);
  world(calacatta, deckGeo, at(0, deckY, 0));

  // Sleek tapered dark obsidian under-hull beneath the concourse (solid spacecraft hull, never a thin plank!)
  const hullShape = new THREE.Shape();
  hullShape.moveTo(31.4, -26.0);
  hullShape.bezierCurveTo(27.0, -23.5, 23.4, -13.0, 23.2, 0);
  hullShape.bezierCurveTo(23.4, 13.0, 27.0, 23.5, 31.4, 26.0);
  hullShape.lineTo(31.4, -26.0);
  const hullGeo = new THREE.ExtrudeGeometry(hullShape, { depth: 1.55, bevelEnabled: false, curveSegments: 28 });
  hullGeo.rotateX(Math.PI / 2);
  world(obsidian, hullGeo, at(0, deckY - .45, 0));

  // East cantilevered wing promenade (balances the station asymmetrically for futuristic poise, clears train x = 36.2+)
  world(obsidian, new THREE.BoxGeometry(2.6, .65, 42), at(line + 4.9, deckY - .35, 0));
  world(calacatta, new THREE.BoxGeometry(2.8, .18, 44), at(line + 4.9, deckY + .02, 0));
  world(champagne, new THREE.BoxGeometry(.08, .22, 44), at(line + 3.50, deckY + .02, 0));
  world(cyanBright, new THREE.BoxGeometry(.05, .04, 46), at(line + 3.55, deckY + .12, 0));

  // Concourse boarding edge lighting, smoked walnut lounge island, and frameless safety screens
  world(champagne, new THREE.BoxGeometry(.14, .18, 56), at(31.60, deckY + .06, 0));
  world(cyanBright, new THREE.BoxGeometry(.06, .04, 55), at(31.66, deckY + .15, 0));
  world(warm, new THREE.BoxGeometry(.05, .04, 48), at(29.4, deckY + .04, 0));
  // Recessed walnut lounge flooring inlay on concourse
  world(walnut, new THREE.BoxGeometry(4.2, .05, 32), at(26.6, deckY + .03, 0));
  world(champagne, new THREE.BoxGeometry(4.36, .04, 32.16), at(26.6, deckY + .02, 0));

  // Sculptural designer waiting lounge pods, marble coffee plinths, and glowing architectural lamps
  for (const z of [-13.5, -7.2, 7.2, 13.5]) {
    world(walnut, new THREE.BoxGeometry(1.15, .40, 3.6), at(26.8, deckY + .24, z));
    world(linen, new THREE.BoxGeometry(1.08, .18, 3.45), at(26.8, deckY + .52, z));
    world(linen, new THREE.BoxGeometry(.24, .54, 3.45), at(26.32, deckY + .72, z));
    world(champagne, new THREE.BoxGeometry(1.22, .04, 3.68), at(26.8, deckY + .07, z));
    world(warm, new THREE.BoxGeometry(1.18, .025, 3.56), at(26.8, deckY + .04, z));
    // Illuminated sculptural pedestal table beside each pod
    world(darkMarble, new THREE.CylinderGeometry(.42, .32, .56, 24), at(28.4, deckY + .30, z));
    world(champagne, new THREE.CylinderGeometry(.44, .44, .03, 24), at(28.4, deckY + .60, z));
    world(opal, new THREE.CylinderGeometry(.14, .18, .28, 16), at(28.4, deckY + .76, z));
  }
  // Low sleek glass platform gates along boarding line (leaving central train door openings clean)
  for (const [z0, z1] of [[-25, -10.5], [10.5, 25]] as const) {
    const len = z1 - z0, mz = (z0 + z1) / 2;
    const gPane = new THREE.PlaneGeometry(len, 1.15).rotateY(Math.PI / 2);
    gPane.translate(31.48, deckY + .62, mz);
    panes.push(gPane);
    world(champagne, new THREE.BoxGeometry(.06, .05, len), at(31.48, deckY + 1.22, mz));
    for (const pz of [z0, mz, z1]) world(obsidian, new THREE.BoxGeometry(.09, 1.22, .09), at(31.48, deckY + .62, pz));
  }
  // Floating holographic departure halo & golden kinetic chandelier over the main concourse
  world(champagne, new THREE.TorusGeometry(2.6, .065, 8, 56).rotateX(Math.PI / 2), at(26.6, deckY + 4.9, 0));
  world(cyanBright, new THREE.TorusGeometry(2.48, .035, 6, 56).rotateX(Math.PI / 2), at(26.6, deckY + 4.84, 0));
  world(warm, new THREE.TorusGeometry(1.65, .04, 6, 48).rotateX(Math.PI / 2), at(26.6, deckY + 4.55, 0));

  // --- C. Sculpted Aerospace Gull-Wing Canopy Vault & Variable-Profile Ribs ---
  const ribCount = 13;
  const canopyRadius = (u: number) => {
    // Swells gracefully wider at the middle concourse (8.2m), tapers sleekly to 6.1m at launch prow & stern
    const bell = Math.cos((u - .5) * Math.PI);
    return 6.05 + 2.35 * bell * bell;
  };
  const canopyCenterX = (u: number) => {
    const bell = Math.cos((u - .5) * Math.PI);
    return line - 1.65 * bell * bell;
  };

  // Sweep 13 sculpted tapered aerospace arch ribs + sweeping gull-wing cantilevered eaves
  for (let i = 0; i < ribCount; i++) {
    const u = i / (ribCount - 1), z = -termLen / 2 + u * termLen;
    const isEnd = i === 0 || i === ribCount - 1;
    const r = canopyRadius(u), cx = canopyCenterX(u), cy = deckY + 1.2;

    // Sweeping aerodynamic arch rib spanning from west outer concourse over the track to east cantilever
    const archPts: THREE.Vector3[] = [];
    const segs = mobile ? 24 : 36;
    for (let k = 0; k <= segs; k++) {
      const a = -0.18 + (Math.PI + 0.36) * (k / segs);
      // Slightly pointed gothic-aerospace crown for dramatic vertical majesty!
      const crownLift = Math.pow(Math.max(0, Math.sin(a)), 2.2) * (1.35 + (isEnd ? .5 : 0));
      archPts.push(new THREE.Vector3(cx + Math.cos(a) * (r + (isEnd ? .45 : 0)), cy + Math.sin(a) * r + crownLift, z));
    }
    world(isEnd ? titanium : pearl, sweptRib(archPts, isEnd ? .36 : .20, isEnd ? .52 : .30), new THREE.Matrix4());

    // Inner recessed obsidian spine + luminous dual-tone architectural light blade!
    const innerPts = archPts.map(p => {
      const dx = p.x - cx, dy = p.y - cy, l = Math.max(.1, Math.hypot(dx, dy));
      return new THREE.Vector3(p.x - dx / l * (isEnd ? .56 : .34), p.y - dy / l * (isEnd ? .56 : .34), z);
    });
    world(isEnd ? cyanBright : (i % 2 === 0 ? warm : cyan), new THREE.TubeGeometry(new THREE.CatmullRomCurve3(innerPts), segs, isEnd ? .095 : .042, 6), new THREE.Matrix4());

    // Sweeping exterior aerodynamic gull-wing eaves on primary ribs
    if (!isEnd && i % 2 === 1) {
      for (const side of [-1, 1]) {
        const wing = new THREE.CatmullRomCurve3([
          new THREE.Vector3(cx + side * (r * .78), cy + r * .68, z),
          new THREE.Vector3(cx + side * (r + 2.4), cy + r * .55, z),
          new THREE.Vector3(cx + side * (r + 4.2), cy + r * .72, z),
        ]);
        world(champagne, sweptRib(wing.getPoints(8), .10, .14), new THREE.Matrix4());
      }
    }
  }

  // Longitudinal sweeping champagne-bronze & titanium spine beams + diagonal aerospace diagrid mullions
  const spineAngles = [0.12, 0.58, 1.08, Math.PI / 2, Math.PI - 1.08, Math.PI - 0.58, Math.PI - 0.12];
  for (const a of spineAngles) {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 24; i++) {
      const u = i / 24, z = -termLen / 2 + u * termLen;
      const r = canopyRadius(u), cx = canopyCenterX(u), cy = deckY + 1.2;
      const crownLift = Math.pow(Math.max(0, Math.sin(a)), 2.2) * 1.35;
      pts.push(new THREE.Vector3(cx + Math.cos(a) * r, cy + Math.sin(a) * r + crownLift, z));
    }
    const isApex = Math.abs(a - Math.PI / 2) < .05;
    world(isApex ? champagne : obsidian, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 32, isApex ? .14 : .065, 6), new THREE.Matrix4());
    if (isApex) {
      const apexGlow = pts.map(p => new THREE.Vector3(p.x, p.y - .20, p.z));
      world(warm, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(apexGlow), 32, .045, 5), new THREE.Matrix4());
    }
  }

  // Continuous sculpted panoramic crystalline glass canopy vault (matched exactly to the swelling radius!)
  {
    const nz = 24, na = mobile ? 24 : 40;
    const gPos: number[] = [], gIdx: number[] = [];
    for (let j = 0; j <= nz; j++) {
      const u = j / nz, z = -termLen / 2 + u * termLen;
      const r = canopyRadius(u) - .14, cx = canopyCenterX(u), cy = deckY + 1.2;
      for (let k = 0; k <= na; k++) {
        const a = -0.10 + (Math.PI + 0.20) * (k / na);
        const crownLift = Math.pow(Math.max(0, Math.sin(a)), 2.2) * 1.35;
        gPos.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r + crownLift, z);
      }
    }
    for (let j = 0; j < nz; j++) for (let k = 0; k < na; k++) {
      const i0 = j * (na + 1) + k, i1 = i0 + na + 1;
      gIdx.push(i0, i1, i0 + 1, i0 + 1, i1, i1 + 1);
    }
    const vaultGlass = new THREE.BufferGeometry();
    vaultGlass.setAttribute("position", new THREE.Float32BufferAttribute(gPos, 3));
    vaultGlass.setIndex(gIdx);
    panes.push(vaultGlass);
  }

  // --- D. Grand Seaward Launch Accelerator Portal (z = -30 .. -42, transitioning seamlessly into the Vacuum Tube!) ---
  for (let i = 0; i < 3; i++) {
    const z = -termLen / 2 - 3.6 - i * 4.4;
    const r = 6.2 - i * .22;
    const m = at(line, deckY + 1.15, z);
    world(obsidian, new THREE.TorusGeometry(r + .18, .22 - i * .03, 8, 64), m);
    world(champagne, new THREE.TorusGeometry(r, .09, 6, 64), m);
    world(i === 0 ? cyanBright : cyan, new THREE.TorusGeometry(r - .16, .055, 6, 64), m);
  }

  // =========================================================================
  // 8. ARCHITECTURAL LIGHTING & PBR SURFACE SHADER
  // =========================================================================
  const solid = new THREE.Mesh(b.build(), builtMaterial({ skins,
    light: `
      vec3 q = vec3(wp.x / ${floorScale.toFixed(3)}, (wp.y - ${ground.toFixed(1)}) / ${heightScale.toFixed(3)}, wp.z / ${floorScale.toFixed(3)});
      float room = step(abs(q.x), 10.02) * step(abs(q.z), 6.0) * step(-.4, q.y) * step(q.y, 12.66);
      float u = max(0., (${westSpring.toFixed(1)} - q.x) / ${westRadius.toFixed(2)});
      float hall = step(q.x, -10.) * step(u * u + q.z * q.z / 36.4, 1.) * step(-1.2, q.y) * step(q.y, 7.95 - .089 * q.z * q.z);
      float pent = step(-10.8, q.x) * step(q.x, 4.8) * step(-3.4, q.z) * step(q.z, 3.6) * step(13.2, q.y) * step(q.y, 18.6);
      vec3 sum = vec3(0.);
      if (room > .5){
        vec3 l = vec3(0., 8.6, -.4) - q;
        sum += vec3(1., .68, .38) * (max(0., dot(n, normalize(l))) * .75 + .25) * 68. / (22. + dot(l, l));
        l = vec3(-3., 3., 0.) - q;
        sum += vec3(1., .62, .34) * (max(0., dot(n, normalize(l))) * .7 + .3) * 26. / (9. + dot(l, l));
      }
      if (hall > .5){
        vec3 l = vec3(clamp(q.x, -30., -13.), 3.4, 0.) - q;
        sum += vec3(1., .65, .38) * (max(0., dot(n, normalize(l))) * .7 + .3) * 28. / (7. + dot(l, l));
        l = vec3(-21.2, 7.4, 0.) - q;
        sum += vec3(.32, .74, 1.) * max(0., dot(n, normalize(l))) * 14. / (14. + dot(l, l));
      }
      if (pent > .5){
        vec3 l = vec3(-3.0, 17.5, -.2) - q;
        sum += vec3(1., .68, .36) * (max(0., dot(n, normalize(l))) * .72 + .28) * 34. / (10. + dot(l, l));
      }
      if (room + hall + pent < .5){
        // Architectural terrace grazing uplight + cliff colonnade warm wash + penthouse eave glow
        float low = max(0., q.y + .2);
        sum += vec3(1., .60, .30) * (1.15 * exp(-low * .36) + .08) * (1. - .65 * abs(n.y)) * step(-.8, q.y) * smoothstep(46., 34., abs(q.x));
        // Soffit underside warm bounce
        sum += vec3(1., .62, .34) * .36 * smoothstep(0., -1., n.y) * step(4.5, q.y) * step(wp.x, 18.0);
        // Lower cliff colonnade grotto warm wash
        float grotto = smoothstep(-9.0, -2.0, q.y) * smoothstep(0.4, -1.2, q.y) * smoothstep(42., 32., abs(q.x + 11.));
        sum += vec3(1., .54, .22) * .52 * grotto;
        // Turquoise infinity pool upward caustic bounce onto the main glass blade & cornice
        vec3 pDist = q - vec3(0., 0., -8.5);
        sum += vec3(.06, .58, .72) * .34 * exp(-dot(pDist * vec3(.09, .14, .18), pDist * vec3(.09, .14, .18)));
      }
      // Futuristic Aether Terminal dual-zone architectural lighting (warm concourse + plasma cyan launch bay)
      if (wp.x > 13.5 && abs(wp.z) < 38.){
        float dTerm = length(vec2(wp.x - 32.0, wp.y - 19.5));
        float dConcourse = length(vec2(wp.x - 27.0, wp.y - 19.0));
        sum += vec3(1., .68, .40) * .56 * exp(-max(0., dConcourse - 4.5) * .28);
        sum += vec3(.14, .76, 1.) * .42 * exp(-max(0., dTerm - 5.2) * .22) * smoothstep(10., -26., wp.z);
        sum += vec3(1., .72, .44) * .24 * smoothstep(0., -1., n.y) * exp(-abs(wp.y - 24.) * .15);
      }
      // Architectural crevice AO and fine stone grain
      float ao = .84 + .16 * smoothstep(-14., 16., wp.y);
      vec4 t = texture(noiseMap, vec2(wp.x + wp.z, wp.y * 4.5) * .042);
      float grain = fi.y < .3 && fi.z < .01 && skinnedHere < .5 ? .82 + .36 * t.b : 1.;
      float weather = skinnedHere * (1. - fi.y) * (.86 + .14 * smoothstep(.28, .72, texture(noiseMap, vec2(dot(wp.xz, vec2(.7, .7)) * .085, wp.y * .014)).r));
      c = c * ao * grain * mix(1., weather, skinnedHere) + albedo * (1. - fi.y * .55) * sum * grain * (1. - min(fi.z, 1.));
    `,
  }));
  solid.name = "Sky Rail residence"; (solid.material as THREE.Material).side = THREE.DoubleSide; solid.geometry.computeBoundingSphere(); scene.add(solid);

  // Architectural optical low-iron panoramic glass (residence + skybridge + Aether Terminal vault)
  const glassGeometry = new THREE.BufferGeometry(), pos: number[] = [], nor: number[] = [];
  for (const g of panes) {
    const f = g.index ? g.toNonIndexed() : g;
    pos.push(...f.attributes.position.array);
    f.computeVertexNormals();
    nor.push(...f.attributes.normal.array);
    g.dispose(); if (f !== g) f.dispose();
  }
  glassGeometry.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  glassGeometry.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  const board = { value: null as THREE.Texture | null }, boardOn = { value: 0 };
  const glass = new THREE.Mesh(glassGeometry, new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms: surfaceUniforms(), transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: "out vec3 wp, wn; void main(){ wp = position; wn = normal; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }",
    fragmentShader: `precision highp float; ${airGlsl}${surfaceGlsl} in vec3 wp, wn; out vec4 o;
      void main(){
        vec3 n = normalize(wn), v = normalize(eye - wp); if (dot(n, v) < 0.) n = -n;
        float nv = max(0., dot(n, v));
        float fr = .04 + .86 * pow(1. - nv, 4.2);
        n = normalize(n + (texture(noiseMap, wp.xy * .018 + wp.z * .018).rgb - .5) * .016);
        vec3 r = reflect(-v, n);
        vec3 c = skyMirror(r, .04) * fr * 1.65 + keyLight * pow(max(0., dot(r, moonDir)), 650.) * 6.5;
        // Subtle sapphire-crystal tint on the futuristic terminal canopy, warm bronze sheen on the residence
        float inTerm = smoothstep(18., 24., wp.x);
        c += mix(vec3(.04, .055, .05), vec3(.02, .08, .12), inTerm) * (.18 + .32 * fr);
        // Subtle architectural diagrid reflection highlight on the Aether Terminal vault
        if (inTerm > .5 && wp.y > 18.2){
          float d1 = abs(fract((wp.z + wp.x * .85) * .22) - .5), d2 = abs(fract((wp.z - wp.x * .85) * .22) - .5);
          float grid = smoothstep(.022, .006, min(d1, d2));
          c += vec3(.55, .86, 1.) * grid * (.16 + .45 * fr);
        }
        float a = fr * .72 + .04, far = airDepth(length(wp - eye), eye.y, wp.y);
        o = vec4(c * (1. - far), a * (1. - far));
      }`,
  }));
  glass.name = "Sky Rail residence glass"; glass.renderOrder = 4; glassGeometry.computeBoundingSphere(); scene.add(glass);

  // Live market wall facing the sea (visible from the Sky Rail as you sweep past the mansion!)
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(15.2, 15.2 * .4775).rotateY(Math.PI), new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, uniforms: { board, boardOn },
    vertexShader: "out vec2 u; void main(){ u = uv; gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.); }",
    fragmentShader: "precision highp float; uniform sampler2D board; uniform float boardOn; in vec2 u; out vec4 o; void main(){ vec4 t = texture(board, u); vec2 e = min(u, 1. - u); float a = t.a * boardOn * smoothstep(0., .02, min(e.x, e.y)); o = vec4(t.rgb * a * 1.15, a * .72); }",
  }));
  wall.position.set(0, ground + 7.2, -8.05); wall.renderOrder = 5; wall.visible = false; scene.add(wall);
  for (const m of Object.values(stand)) m.dispose();
  return {
    showBoard(texture: THREE.Texture | null, on: boolean) { board.value = texture; boardOn.value = on ? 1 : 0; wall.visible = on && !!texture; },
    dispose() { estateTrees.dispose(); for (const m of [solid, glass, wall]) { scene.remove(m); m.geometry.dispose(); (m.material as THREE.Material).dispose(); } },
  };
}
