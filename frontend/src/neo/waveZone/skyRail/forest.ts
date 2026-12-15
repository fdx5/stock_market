import * as THREE from "three";
import { airGlsl, airUniforms } from "./air";
import { inflate, landCentre, type Land } from "./land";
import { landLightGlsl } from "./terrain";

/** High-resolution 1024x1024 procedural botanical foliage texture atlas:
 *  - Tile (0,0): Nordic Spruce / Fir needle bough spray (hundreds of individual needles + twigs + sky gaps)
 *  - Tile (1,0): Coastal Pine / Cedar long-needle whorl plumes (radiating starburst needle fans)
 *  - Tile (0,1): Broadleaf Alpine Birch / Mountain Maple leaf-cluster spray (280+ serrated individual leaves)
 *  - Tile (1,1): Woodland Fern Frond & Alpine Heather undergrowth spray
 *  Replaces ALL solid cone/ball approximations ("초가집") with crisp alpha-cutout real botanical silhouettes! */
let sharedAtlas: THREE.CanvasTexture | null = null;
let sharedAtlasRefs = 0;

function acquireFoliageAtlas(): THREE.CanvasTexture {
  sharedAtlasRefs++;
  if (sharedAtlas) return sharedAtlas;

  const S = 1024, H = 512;
  const canvas = document.createElement("canvas");
  canvas.width = S; canvas.height = S;
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, S, S);
  ctx.lineCap = "round"; ctx.lineJoin = "round";

  let seed = 918273;
  const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;

  // Helper: draw one sharp tapered pine/spruce needle
  const needle = (x: number, y: number, ang: number, len: number, w: number, col: string) => {
    const ex = x + Math.cos(ang) * len, ey = y + Math.sin(ang) * len;
    ctx.strokeStyle = col; ctx.lineWidth = w;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(ex, ey); ctx.stroke();
  };

  // =========================================================================
  // TILE (0, 0): NORDIC SPRUCE / FIR NEEDLE BOUGH SPRAY (x: 0..512, y: 0..512)
  // =========================================================================
  {
    const ox = 0, oy = 0, cx = ox + 256, baseY = oy + 492, tipY = oy + 26;
    // Woody central shoot
    ctx.strokeStyle = "#3a291c"; ctx.lineWidth = 10;
    ctx.beginPath(); ctx.moveTo(cx, baseY); ctx.quadraticCurveTo(cx + 8, oy + 250, cx, tipY); ctx.stroke();

    // Alternating lateral conifer sub-branches fanning gracefully outward
    const shoots = 15;
    for (let i = 0; i < shoots; i++) {
      const f = i / (shoots - 1);
      const sy = baseY - 26 - f * (baseY - tipY - 46);
      const env = Math.sin(Math.pow(f, .72) * Math.PI * .92 + .14);
      for (const side of [-1, 1]) {
        const len = (58 + 165 * env) * (.82 + .34 * rnd());
        const ang = -Math.PI / 2 + side * (.62 + .46 * (1 - f * .55)) + (rnd() - .5) * .12;
        const ex = cx + Math.cos(ang) * len, ey = sy + Math.sin(ang) * len;
        const mx = (cx + ex) * .5 + side * 6, my = (sy + ey) * .5 - 10;
        // Sub-branch woody twig
        ctx.strokeStyle = "#423022"; ctx.lineWidth = Math.max(2.2, 5.2 * (1 - f * .65));
        ctx.beginPath(); ctx.moveTo(cx, sy); ctx.quadraticCurveTo(mx, my, ex, ey); ctx.stroke();

        // Dense crisp individual conifer needles along both sides of each sub-branch!
        const nCount = Math.floor(len * .52);
        for (let k = 0; k < nCount; k++) {
          const t = k / Math.max(1, nCount - 1);
          const it = 1 - t;
          const bx = it * it * cx + 2 * it * t * mx + t * t * ex;
          const by = it * it * sy + 2 * it * t * my + t * t * ey;
          for (const ns of [-1, 1]) {
            const nAng = ang + ns * (.42 + .44 * rnd());
            const nLen = (14 + 22 * (1 - t * .52)) * (.75 + .45 * rnd());
            const bright = .22 + .55 * t + .28 * f + (rnd() - .5) * .22;
            const r = Math.round(32 + bright * 72);
            const g = Math.round(74 + bright * 124);
            const b = Math.round(52 + bright * 78);
            needle(bx, by, nAng, nLen, 2.0 + 1.4 * (1 - t * .4), `rgb(${r},${g},${b})`);
          }
        }
      }
    }
    // Leader needles along the central shoot & apical bud tip
    for (let k = 0; k < 78; k++) {
      const t = k / 77;
      const by = baseY - 22 - t * (baseY - tipY - 18);
      for (const ns of [-1, 1]) {
        const nAng = -Math.PI / 2 + ns * (.36 + .38 * rnd());
        const nLen = (16 + 20 * (1 - t * .5)) * (.8 + .4 * rnd());
        const br = .35 + .55 * t;
        needle(cx, by, nAng, nLen, 2.4, `rgb(${Math.round(38 + br * 74)},${Math.round(88 + br * 128)},${Math.round(60 + br * 82)})`);
      }
    }
  }

  // =========================================================================
  // TILE (1, 0): COASTAL PINE / CEDAR LONG-NEEDLE WHORL PLUME (x: 512..1024, y: 0..512)
  // =========================================================================
  {
    const ox = H, oy = 0, cx = ox + 256, baseY = oy + 480;
    const forks = [
      [cx, baseY, cx - 140, oy + 225, cx - 190, oy + 110],
      [cx, baseY, cx + 135, oy + 235, cx + 185, oy + 115],
      [cx, baseY, cx - 42, oy + 210, cx - 68, oy + 64],
      [cx, baseY, cx + 48, oy + 200, cx + 76, oy + 60],
      [cx, baseY, cx, oy + 280, cx + 6, oy + 148],
    ];
    for (const [x0, y0, mx, my, x1, y1] of forks) {
      ctx.strokeStyle = "#463122"; ctx.lineWidth = 7.5;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(mx, my, x1, y1); ctx.stroke();
      // Starburst pine-needle rosettes clustered along mid & tip of each fork (open sky between whorls!)
      const stops = [.42, .65, .84, 1.0];
      for (const t of stops) {
        const it = 1 - t;
        const rx = it * it * x0 + 2 * it * t * mx + t * t * x1;
        const ry = it * it * y0 + 2 * it * t * my + t * t * y1;
        const needles = Math.round(28 + 18 * t);
        for (let k = 0; k < needles; k++) {
          const a = -Math.PI + (k / (needles - 1)) * Math.PI * 1.45 - .22 + (rnd() - .5) * .16;
          const len = (24 + 34 * (.6 + .5 * t)) * (.72 + .52 * rnd());
          const br = .18 + .64 * t + .22 * Math.max(0, -Math.sin(a)) + (rnd() - .5) * .18;
          const r = Math.round(30 + br * 68);
          const g = Math.round(78 + br * 126);
          const b = Math.round(64 + br * 92);
          needle(rx, ry, a, len, 1.9 + 1.3 * rnd(), `rgb(${r},${g},${b})`);
        }
      }
    }
  }

  // =========================================================================
  // TILE (0, 1): BROADLEAF BIRCH / MOUNTAIN MAPLE LEAF SPRAY (x: 0..512, y: 512..1024)
  // =========================================================================
  {
    const ox = 0, oy = H, cx = ox + 256, baseY = oy + 492;
    const drawLeaf = (x: number, y: number, ang: number, rx: number, ry: number, col: string) => {
      ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(rx * .45, -ry, rx, 0);
      ctx.quadraticCurveTo(rx * .45, ry, 0, 0);
      ctx.fill();
      // Subtle central midrib vein
      ctx.strokeStyle = "rgba(255,255,255,0.16)"; ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.moveTo(2, 0); ctx.lineTo(rx * .82, 0); ctx.stroke();
      ctx.restore();
    };
    // Delicate forked woody twigs
    const twigs: [number, number, number, number, number, number][] = [
      [cx, baseY, cx - 12, oy + 260, cx + 6, oy + 42],
      [cx - 4, oy + 380, cx - 96, oy + 310, cx - 188, oy + 195],
      [cx + 4, oy + 360, cx + 98, oy + 290, cx + 190, oy + 175],
      [cx - 6, oy + 250, cx - 92, oy + 180, cx - 165, oy + 85],
      [cx + 6, oy + 230, cx + 95, oy + 165, cx + 165, oy + 72],
      [cx - 2, oy + 150, cx - 55, oy + 100, cx - 92, oy + 44],
      [cx + 2, oy + 145, cx + 56, oy + 96, cx + 94, oy + 42],
    ];
    for (const [x0, y0, mx, my, x1, y1] of twigs) {
      ctx.strokeStyle = "#3e2e24"; ctx.lineWidth = 4.2;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(mx, my, x1, y1); ctx.stroke();
      // Individual pointed leaves clustered along twigs with natural transparent sky gaps!
      const leaves = 36;
      for (let k = 0; k < leaves; k++) {
        const t = .14 + (k / (leaves - 1)) * .88;
        const it = 1 - t;
        const bx = it * it * x0 + 2 * it * t * mx + t * t * x1 + (rnd() - .5) * 32;
        const by = it * it * y0 + 2 * it * t * my + t * t * y1 + (rnd() - .5) * 32;
        const ang = Math.atan2(y1 - y0, x1 - x0) + (rnd() - .5) * 2.4;
        const len = 24 + 28 * rnd(), wid = 10 + 13 * rnd();
        const br = .20 + .68 * (1 - (by - oy) / H) + (rnd() - .5) * .28;
        const r = Math.round(52 + br * 110);
        const g = Math.round(92 + br * 134);
        const b = Math.round(48 + br * 74);
        drawLeaf(bx, by, ang, len, wid, `rgb(${r},${g},${b})`);
      }
    }
  }

  // =========================================================================
  // TILE (1, 1): WOODLAND FERN FROND & ALPINE HEATHER SPRAY (x: 512..1024, y: 512..1024)
  // =========================================================================
  {
    const ox = H, oy = H, cx = ox + 256, baseY = oy + 494, tipY = oy + 30;
    ctx.strokeStyle = "#2b4d32"; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(cx, baseY); ctx.quadraticCurveTo(cx + 10, oy + 260, cx, tipY); ctx.stroke();
    const pairs = 22;
    for (let i = 0; i < pairs; i++) {
      const f = i / (pairs - 1);
      const sy = baseY - 28 - f * (baseY - tipY - 34);
      const env = Math.sin(Math.pow(f, .62) * Math.PI * .95 + .10);
      for (const side of [-1, 1]) {
        const len = (36 + 155 * env) * (.86 + .24 * rnd());
        const ang = -Math.PI / 2 + side * (1.02 - .34 * f) + (rnd() - .5) * .08;
        const ex = cx + Math.cos(ang) * len, ey = sy + Math.sin(ang) * len;
        ctx.strokeStyle = "#356640"; ctx.lineWidth = 2.6;
        ctx.beginPath(); ctx.moveTo(cx, sy); ctx.lineTo(ex, ey); ctx.stroke();
        // Serrated fern pinnae leaflets along each frond arm
        const subs = Math.max(4, Math.floor(len / 11));
        for (let s = 1; s <= subs; s++) {
          const st = s / subs;
          const px = cx + (ex - cx) * st, py = sy + (ey - sy) * st;
          const lLen = (9 + 14 * (1 - st * .6)) * (.8 + .35 * rnd());
          const br = .25 + .62 * f + .18 * st;
          const col = `rgb(${Math.round(44 + br * 80)},${Math.round(98 + br * 128)},${Math.round(52 + br * 74)})`;
          needle(px, py, ang + .65, lLen, 3.2, col);
          needle(px, py, ang - .65, lLen, 3.2, col);
        }
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  sharedAtlas = tex;
  return tex;
}

function releaseFoliageAtlas() {
  sharedAtlasRefs = Math.max(0, sharedAtlasRefs - 1);
  if (sharedAtlasRefs === 0 && sharedAtlas) {
    sharedAtlas.dispose();
    sharedAtlas = null;
  }
}

/** Shared builder utilities for real 3D branching trunks + curved/V-creased alpha-tested branch cards. */
type CardArrays = { distant?: boolean; pos: number[]; nor: number[]; uv: number[]; tip: number[]; part: number[]; idx: number[] };

function addWoodBranch(
  a: CardArrays,
  x0: number, y0: number, z0: number,
  x1: number, y1: number, z1: number,
  r0: number, r1: number, segs: number, sides: number, bend: number,
) {
  const base = a.pos.length / 3;
  const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
  const dir = new THREE.Vector3(dx, dy, dz).normalize();
  const ref = Math.abs(dir.y) > .9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const u = new THREE.Vector3().crossVectors(dir, ref).normalize();
  const v = new THREE.Vector3().crossVectors(dir, u).normalize();
  for (let j = 0; j <= segs; j++) {
    const t = j / segs, r = r0 + (r1 - r0) * t;
    const sway = Math.sin(t * Math.PI) * bend;
    const cx = x0 + dx * t + u.x * sway, cy = y0 + dy * t + u.y * sway, cz = z0 + dz * t + u.z * sway;
    for (let i = 0; i <= sides; i++) {
      const ang = (i % sides) / sides * Math.PI * 2, ca = Math.cos(ang), sa = Math.sin(ang);
      const nx = u.x * ca + v.x * sa, ny = u.y * ca + v.y * sa, nz = u.z * ca + v.z * sa;
      a.pos.push(cx + nx * r, cy + ny * r, cz + nz * r);
      a.nor.push(nx, ny, nz); a.uv.push(0, 0); a.tip.push(.15); a.part.push(1);
    }
    if (j > 0) {
      const row = sides + 1, cur = base + j * row, prev = cur - row;
      for (let i = 0; i < sides; i++) a.idx.push(prev + i, cur + i, prev + i + 1, prev + i + 1, cur + i, cur + i + 1);
    }
  }
}

/** Adds a 3D V-creased & gracefully arched botanical branch-spray card (4 triangles, rich 3D volume from all angles!).
 *  tile: 0=spruce bough, 1=coastal pine plume, 2=broadleaf spray, 3=woodland fern. */
function addBranchCard(
  a: CardArrays,
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  width: number,
  length: number,
  droop: number,
  roll: number,
  tile: 0 | 1 | 2 | 3,
  crownCenterY: number,
) {
  const base = a.pos.length / 3;
  const fwd = dir.clone().normalize();
  const ref = Math.abs(fwd.y) > .92 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  let side = new THREE.Vector3().crossVectors(fwd, ref).normalize();
  let up = new THREE.Vector3().crossVectors(side, fwd).normalize();
  if (Math.abs(roll) > 1e-4) {
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const s2 = side.clone().multiplyScalar(cr).addScaledVector(up, sr);
    const u2 = up.clone().multiplyScalar(cr).addScaledVector(side, -sr);
    side = s2; up = u2;
  }

  // UV quadrant with 10px margin to prevent mipmap bleed between botanical tiles
  const tx = tile % 2, ty = tile < 2 ? 1 : 0; // Canvas top=0 -> WebGL v=1
  const u0 = tx * .5 + .012, u1 = tx * .5 + .488;
  const v0 = ty * .5 + .012, v1 = ty * .5 + .488;
  const uMid = (u0 + u1) * .5;

  // 3 rows along branch length (base, mid-arch, drooping tip) x 3 cols (left wing, raised spine, right wing) -> 4-8 tris
  const vRows = [0, .52, 1.0];
  const halfW = width * .5;
  const crease = width * .13; // V-fold lift along center spine gives genuine 3D branch thickness!
  const p = new THREE.Vector3(), n = new THREE.Vector3();

  for (let r = 0; r < 3; r++) {
    const t = vRows[r];
    const arch = Math.sin(t * Math.PI) * length * .07 - t * t * droop;
    const vCoord = v0 + (v1 - v0) * t;
    for (let c = 0; c < 3; c++) {
      const s = c - 1; // -1, 0, +1
      const fold = s === 0 ? crease * (.5 + .5 * t) : -crease * .45;
      p.copy(origin)
        .addScaledVector(fwd, t * length)
        .addScaledVector(side, s * halfW)
        .addScaledVector(up, arch + fold);
      // Smooth spherical crown normal blending eliminates flat polygon creases across cards!
      n.set(p.x, (p.y - crownCenterY) * 1.15 + .18, p.z).normalize();
      n.lerp(up, .38).normalize();
      a.pos.push(p.x, p.y, p.z);
      a.nor.push(n.x, n.y, n.z);
      a.uv.push(c === 0 ? u0 : c === 1 ? uMid : u1, vCoord);
      a.tip.push(.28 + .72 * Math.max(t, Math.abs(s) * .85));
      a.part.push(0);
    }
  }
  // At distance, reuse the four outer vertices. Keep the tips, silhouette
  // and botanical atlas while skipping the subpixel folds of each bough.
  if (a.distant) {
    a.idx.push(base, base + 6, base + 2, base + 2, base + 6, base + 8);
    return;
  }
  // Connect 3x3 grid (8 crisp triangles per detailed arched branch spray)
  for (let r = 0; r < 2; r++) {
    const row0 = base + r * 3, row1 = row0 + 3;
    for (let c = 0; c < 2; c++) {
      a.idx.push(row0 + c, row1 + c, row0 + c + 1, row0 + c + 1, row1 + c, row1 + c + 1);
    }
  }
}

/** Build one of 3 photorealistic real-branching botanical species (NO cones, NO smooth balls, NO thatched roofs!). */
function makeTreeVariant(kind: 0 | 1 | 2, high: boolean) {
  const a: CardArrays = { pos: [], nor: [], uv: [], tip: [], part: [], idx: [] };
  a.distant = !high;
  let seed = 73 + kind * 211;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const o = new THREE.Vector3(), d = new THREE.Vector3();

  if (kind === 0) {
    // SPECIES 0: REAL NORDIC FJORD SPRUCE — slim tapered trunk + spiraled radiating conifer bough sprays!
    addWoodBranch(a, 0, 0, 0, .012, .94, .008, .034, .005, high ? 4 : 2, high ? 5 : 4, .012);
    const count = high ? 24 : 7;
    for (let i = 0; i < count; i++) {
      const f = i / Math.max(1, count - 1);
      const y = .11 + .82 * f + (rnd() - .5) * .025;
      const ang = i * 2.399963 + rnd() * .25; // Golden-angle natural phyllotaxis spiral!
      const len = (.38 * Math.pow(1 - f * .84, .82) + .08) * (.86 + .28 * rnd());
      const wid = len * (.92 + .24 * rnd());
      const pitch = -.22 + .78 * f + (rnd() - .5) * .12; // Lower boughs droop gracefully, upper shoots reach upward!
      o.set(Math.cos(ang) * .018, y, Math.sin(ang) * .018);
      d.set(Math.cos(ang) * Math.cos(pitch), Math.sin(pitch), Math.sin(ang) * Math.cos(pitch));
      addBranchCard(a, o, d, wid, len, len * .16 * (1 - f * .65), (rnd() - .5) * .45, 0, .48);
    }
    // Crossed vertical spruce leader spire at very top
    for (let k = 0; k < 2; k++) {
      o.set(0, .80, 0);
      d.set(.01, 1, .01);
      addBranchCard(a, o, d, .17, .26, .01, k * Math.PI * .5, 0, .55);
    }
  } else if (kind === 1) {
    // SPECIES 1: REAL WINDSWEPT COASTAL PINE / CEDAR — gnarled leaning trunk + visible spreading limbs + starburst pine needle plumes!
    const lx = .08, lz = -.05;
    addWoodBranch(a, 0, 0, 0, lx, .82, lz, .040, .010, high ? 5 : 3, high ? 5 : 4, .028);
    const limbs = high ? 6 : 3;
    for (let i = 0; i < limbs; i++) {
      const f = i / Math.max(1, limbs - 1);
      const ang = i * 2.399963 + .5;
      const startY = .24 + .54 * f;
      const reach = (.28 - .09 * f) * (.85 + .30 * rnd());
      const sx = lx * (startY / .82), sz = lz * (startY / .82);
      const ex = sx + Math.cos(ang) * reach, ey = startY + .06 + .06 * f, ez = sz + Math.sin(ang) * reach;
      if (high || i < 3) addWoodBranch(a, sx, startY, sz, ex, ey, ez, .016 * (1 - f * .4), .005, 2, 4, .014);
      // Attach crossed multi-angle pine-needle plume cards along each real woody limb!
      const sprays = high ? 3 : 2;
      for (let s = 0; s < sprays; s++) {
        const st = .48 + .46 * (s / (sprays - 1));
        const px = sx + (ex - sx) * st, py = startY + (ey - startY) * st, pz = sz + (ez - sz) * st;
        const sa = ang + (s - 1) * .58 + (rnd() - .5) * .25;
        const pLen = (.26 - .05 * f) * (.86 + .28 * rnd());
        o.set(px, py - .02, pz);
        d.set(Math.cos(sa) * .86, .48 + (rnd() - .5) * .24, Math.sin(sa) * .86);
        addBranchCard(a, o, d, pLen * 1.12, pLen, pLen * .08, (s % 2 ? .52 : -.52) + (rnd() - .5) * .25, 1, .56);
      }
    }
    // Crown apex pine plumes
    for (let k = 0; k < (high ? 3 : 2); k++) {
      const ka = k * 2.1 + .3;
      o.set(lx, .76, lz);
      d.set(Math.cos(ka) * .55, .84, Math.sin(ka) * .55);
      addBranchCard(a, o, d, .28, .26, .03, ka, 1, .60);
    }
  } else {
    // SPECIES 2: REAL BROADLEAF ALPINE BIRCH / GOLDEN MOUNTAIN MAPLE — forked trunk + limbs + airy multi-angle leaf sprays!
    addWoodBranch(a, 0, 0, 0, -.015, .44, .01, .032, .014, high ? 3 : 2, high ? 5 : 4, .016);
    const limbs = high ? 6 : 3;
    for (let i = 0; i < limbs; i++) {
      const ang = (i / limbs) * Math.PI * 2 + .35 + (rnd() - .5) * .28;
      const spread = .20 + .12 * rnd();
      const ey = .62 + .24 * (i % 3) * .5;
      const ex = Math.cos(ang) * spread, ez = Math.sin(ang) * spread;
      addWoodBranch(a, -.01, .34 + (i % 2) * .08, .01, ex, ey, ez, .015, .005, 2, 4, .016);
      // Crossed airy broadleaf branch-spray cards framing each real limb!
      const sprays = high ? 4 : 3;
      for (let s = 0; s < sprays; s++) {
        const st = .42 + .58 * (s / Math.max(1, sprays - 1));
        const px = ex * st, py = .36 + (ey - .36) * st, pz = ez * st;
        const sa = ang + (s - 1.5) * .68 + (rnd() - .5) * .35;
        const sLen = (.28 + .10 * rnd()) * (.9 + .18 * st);
        o.set(px, py - .04, pz);
        d.set(Math.cos(sa) * .72, .68 + (rnd() - .5) * .28, Math.sin(sa) * .72);
        addBranchCard(a, o, d, sLen * 1.05, sLen, sLen * .10, (s - 1.5) * .62, 2, .62);
      }
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(a.pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(a.nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(a.uv, 2));
  g.setAttribute("tip", new THREE.Float32BufferAttribute(a.tip, 1));
  g.setAttribute("part", new THREE.Float32BufferAttribute(a.part, 1));
  g.setIndex(a.idx);
  return g;
}

/** Ground landscaping props: real arching alpha-tested woodland fern/heather sprays + craggy mossy granite boulders! */
function makeGroundProp(isRock: boolean) {
  if (isRock) {
    const raw = new THREE.IcosahedronGeometry(1, 1);
    const p = raw.attributes.position, v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const n1 = Math.sin(v.x * 3.7 + v.z * 2.9) * .16 + Math.cos(v.y * 4.3 - v.x * 2.1) * .12;
      p.setXYZ(i, v.x * (1.25 + n1), v.y * (.64 + (v.y > 0 ? .18 : -.12) + n1 * .5) + .20, v.z * (1.05 - n1 * .5));
    }
    raw.computeVertexNormals();
    const g = raw.toNonIndexed();
    const cnt = g.attributes.position.count;
    const tArr = new Float32Array(cnt), pArr = new Float32Array(cnt), uvArr = new Float32Array(cnt * 2);
    for (let i = 0; i < cnt; i++) {
      tArr[i] = Math.max(0, Math.min(1, g.attributes.position.getY(i) * .8 + .25));
      pArr[i] = 2;
    }
    g.setAttribute("uv", new THREE.BufferAttribute(uvArr, 2));
    g.setAttribute("tip", new THREE.BufferAttribute(tArr, 1));
    g.setAttribute("part", new THREE.BufferAttribute(pArr, 1));
    return g;
  }

  // Real arching 3D woodland fern & alpine heather bouquet (9 radiating serrated frond cards — ZERO smooth lumps!)
  const a: CardArrays = { pos: [], nor: [], uv: [], tip: [], part: [], idx: [] };
  const o = new THREE.Vector3(), d = new THREE.Vector3();
  const fronds = 9;
  for (let i = 0; i < fronds; i++) {
    const ang = (i / fronds) * Math.PI * 2 + (i % 2) * .28;
    const outer = i < 6;
    const pitch = outer ? .42 + (i % 3) * .12 : .92 + (i % 2) * .18;
    const len = outer ? .92 + (i % 3) * .14 : .68;
    o.set(Math.cos(ang) * .06, .02, Math.sin(ang) * .06);
    d.set(Math.cos(ang) * Math.cos(pitch), Math.sin(pitch), Math.sin(ang) * Math.cos(pitch));
    addBranchCard(a, o, d, len * .82, len, len * .38, (i % 2 ? .18 : -.18), 3, .30);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(a.pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(a.nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(a.uv, 2));
  g.setAttribute("tip", new THREE.Float32BufferAttribute(a.tip, 1));
  g.setAttribute("part", new THREE.Float32BufferAttribute(a.part, 1));
  g.setIndex(a.idx);
  return g;
}

/** Shared shader factory so both the 102k-tree mountain forest AND the mansion estate landscaping share identical real-foliage quality! */
function makeBotanicalMaterial(atlas: THREE.CanvasTexture, uniforms: Record<string, THREE.IUniform>, hasLandLight: boolean) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, side: THREE.DoubleSide,
    uniforms: { ...airUniforms, ...uniforms, foliageMap: { value: atlas } },
    vertexShader: `precision highp float; ${airGlsl}${hasLandLight ? landLightGlsl : ""}
      in vec4 place; in float tip, part; uniform float reach;
      out vec3 wp, wn, lit; out vec2 fuv; out float up, edge, kind, hue, camDist;
      void main(){
        float h1 = fract(sin(dot(place.xz, vec2(12.9898, 78.233))) * 43758.5453);
        float h2 = fract(sin(dot(place.xz, vec2(39.346, 11.135))) * 24634.6345);
        float h3 = fract(sin(dot(place.xz, vec2(93.989, 67.345))) * 15731.743);
        float a = h1 * 6.2831853, cs = cos(a), sn = sin(a); mat2 R = mat2(cs, sn, -sn, cs);
        float d = length(place.xyz - eye), grow = smoothstep(reach, reach * .78, d);
        vec3 p = position; p.xz = R * p.xz; vec3 n = normal; n.xz = R * n.xz;
        if (part > 1.5) {
          p *= vec3(.75 + .85 * h2, .62 + .72 * h3, .75 + .85 * fract(h1 * 3.7)) * place.w * grow;
        } else {
          float stout = .88 + .38 * h2;
          float stretch = .86 + .36 * fract(h1 * 9.7);
          p *= vec3(stout, stretch, stout) * place.w * grow;
          p.x += (h2 - .5) * .09 * p.y; p.z += (fract(h1 * 5.3) - .5) * .09 * p.y;
          // Gentle natural wind sway in the outer boughs & leaves!
          float gust = sin(clock * 1.35 + place.x * .06 + place.z * .04) * .0014 * tip;
          p.xz += vec2(gust, cos(clock * 1.12 + place.z * .06) * .0011 * tip) * p.y * p.y;
        }
        wp = place.xyz + p; wn = normalize(n); fuv = uv; up = clamp(position.y, 0., 1.); edge = tip; kind = part; hue = h2; camDist = d;
        ${hasLandLight ? `
        vec2 q = abs(place.xz - vec2(0., -1280.)); float w = 1. - smoothstep(2380., 2530., max(q.x, q.y));
        lit = bakedLight(place.xz, w) * vec3(1., 1., 0.); lit.b = textureLod(cover5, (place.xz - vec2(0., -1280.)) / 5120. + .5, 0.).b;` : `
        lit = vec3(.92, .95, .35);`}
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.);
      }`,
    fragmentShader: `precision highp float; ${airGlsl}
      uniform sampler2D foliageMap;
      in vec3 wp, wn, lit; in vec2 fuv; in float up, edge, kind, hue, camDist; out vec4 o;
      void main(){
        vec3 n = normalize(wn);
        vec3 V = normalize(eye - wp);
        vec4 nSample = texture(noiseMap, wp.xz * .38 + wp.y * .26);
        float g = nSample.b;

        if (kind > 1.5) {
          // Craggy moss-draped & frost-dusted alpine granite boulders
          n = normalize(n + (nSample.rgb - .5) * .72);
          float mossMask = smoothstep(.38, .78, n.y + (g - .5) * .45) * smoothstep(220., 35., wp.y);
          float snowMask = smoothstep(55., 160., wp.y + (g - .5) * 65.) * smoothstep(.42, .80, n.y);
          vec3 rock = mix(vec3(.048, .056, .070), vec3(.150, .162, .184), g);
          vec3 moss = mix(vec3(.032, .082, .050), vec3(.086, .148, .082), nSample.a);
          vec3 col = mix(rock, moss, mossMask * .82);
          col = mix(col, vec3(.84, .91, 1.0), snowMask * .88);
          float nl = max(0., dot(n, moonDir));
          vec3 H = normalize(V + moonDir);
          vec3 c = col * (keyLight * lit.r * nl * 1.48 + skyLight(n) * lit.g * 1.98) + keyLight * lit.r * pow(max(0., dot(n, H)), 28.) * (.14 + .22 * snowMask);
          o = vec4(throughAir(c, wp), 1.);
          return;
        }

        vec3 col;
        float leafTip = edge;
        if (kind > .5) {
          // Real weathered cedar / alpine bark on visible trunks & limbs
          col = vec3(.064, .046, .034) * (.68 + .64 * g);
        } else {
          // Sample high-res botanical needle/leaf/fern atlas with distance-adaptive mipmap alpha-coverage preservation!
          vec4 tex = texture(foliageMap, fuv);
          float mipBoost = smoothstep(80., 560., camDist) * .22;
          float alphaCut = mix(.42, .20, smoothstep(90., 520., camDist));
          if (tex.a < max(.055, alphaCut - mipBoost)) discard;

          // Rich species color modulation driven directly by painted needle/leaf depth variation!
          float lum = dot(tex.rgb, vec3(.299, .587, .114));
          vec3 tint = hue < .38 ? vec3(.58, .86, .68)      // Deep boreal fjord emerald
                    : hue < .62 ? vec3(.52, .88, .96)      // Blue-silver alpine spruce
                    : hue < .78 ? vec3(.72, .94, .66)      // Fresh Nordic sage-pine
                    : hue < .91 ? vec3(1.22, .86, .34)     // Warm golden-amber larch/maple
                    : vec3(1.06, .66, .42);                // Russet-copper autumn birch
          col = tex.rgb * tint * (.42 + .52 * lum);
          // Natural snow/frost clinging delicately to upward-facing upper needles & leaves!
          float snow = smoothstep(56., 175., wp.y + (g - .5) * 80.) * smoothstep(.24, .70, n.y + (g - .5) * .42) * smoothstep(.18, .65, lum);
          col = mix(col, vec3(.84, .91, 1.0) * (.86 + .20 * lum), snow * .88);
          leafTip = clamp(edge * .6 + lum * .65, 0., 1.);
        }

        // Soft wrap lighting across spherical crown normals + real subsurface moonlight translucency through needles/leaves!
        float ao = mix(.38, 1., smoothstep(0., .85, up)) * mix(.58, 1., leafTip) * (.56 + .44 * lit.g);
        float nl = max(0., dot(n, moonDir) * .78 + .22);
        float back = pow(max(0., dot(normalize(wp - eye), moonDir)), 2.4) * leafTip * (1. - kind);
        float rim = pow(max(0., 1. - abs(dot(n, V))), 2.6) * leafTip * (1. - kind);
        vec3 rimTint = mix(vec3(.20, .54, .68), vec3(.38, .82, .74), aurora) * rim * .22;
        vec3 warmBounce = vec3(5.0, 2.35, .82) * lit.b * lit.b * .62 * (1. - up * .65);
        vec3 c = col * (keyLight * lit.r * (nl * 1.48 + back * 1.38) + skyLight(n) * ao * 2.38 + warmBounce) + rimTint * ao;
        o = vec4(throughAir(c, wp), 1.);
      }`,
  });
}

/** Exported real-branching estate tree mesh for the cliffside residence & terrace planters (replaces old cone trees!). */
export function buildEstateTrees(scene: THREE.Scene, placements: { x: number; y: number; z: number; h: number }[], mobile: boolean) {
  const atlas = acquireFoliageAtlas();
  const shape = makeTreeVariant(1, !mobile);
  const g = new THREE.InstancedBufferGeometry();
  g.setIndex(shape.index);
  for (const k of Object.keys(shape.attributes)) g.setAttribute(k, shape.attributes[k]);
  const arr = new Float32Array(placements.length * 4);
  placements.forEach((p, i) => arr.set([p.x, p.y, p.z, p.h], i * 4));
  g.setAttribute("place", new THREE.InstancedBufferAttribute(arr, 4));
  g.instanceCount = placements.length;
  const mat = makeBotanicalMaterial(atlas, { reach: { value: 1800 } }, false);
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false; mesh.name = "Sky Rail estate pines"; mesh.renderOrder = 2;
  scene.add(mesh);
  return {
    dispose() { scene.remove(mesh); g.dispose(); mat.dispose(); releaseFoliageAtlas(); },
  };
}

export async function buildForest(scene: THREE.Scene, land: Land, mobile: boolean, signal: AbortSignal) {
  const raw = await inflate("trees.bin", 0, signal), count = Math.floor(raw.length / 5);
  const dx = new Int16Array(raw.buffer, raw.byteOffset, count);
  const dz = new Int16Array(raw.slice(count * 2, count * 4).buffer);
  const size = raw.subarray(count * 4);

  const all = new Float32Array(count * 4);
  const species = new Uint8Array(count);
  const blocks = new Map<number, { from: number; to: number; box: THREE.Sphere }>();
  for (let i = 0, x = 0, z = 0; i < count; i++) {
    x = (x + dx[i]) & 0xffff; z = (z + dz[i]) & 0xffff;
    const wx = x * .08 - 2560 + landCentre.x, wz = z * .08 - 2560 + landCentre.z, y = land.heightAt(wx, wz);
    all.set([wx, y - .55, wz, 8.8 + size[i] / 255 * 13.0], i * 4);
    const h = Math.abs(Math.sin(wx * .137 + wz * .291) * 43758.5453) % 1;
    species[i] = y < 34 && h < .36 ? 1 : h > .66 ? 2 : 0;
    const k = Math.floor((wz - landCentre.z + 2560) / 80) * 64 + Math.floor((wx - landCentre.x + 2560) / 80);
    let b = blocks.get(k);
    if (!b) blocks.set(k, b = { from: i, to: i, box: new THREE.Sphere(new THREE.Vector3(wx, y, wz), 75) });
    b.to = i + 1;
    if (i % 20000 === 19999) await new Promise(r => setTimeout(r));
  }
  for (const b of blocks.values()) {
    const c = new THREE.Vector3();
    for (let i = b.from; i < b.to; i++) c.add(new THREE.Vector3(all[i * 4], all[i * 4 + 1], all[i * 4 + 2]));
    b.box.center.copy(c.multiplyScalar(1 / (b.to - b.from)));
    let r = 0;
    for (let i = b.from; i < b.to; i++) r = Math.max(r, Math.hypot(all[i * 4] - b.box.center.x, all[i * 4 + 1] - b.box.center.y, all[i * 4 + 2] - b.box.center.z));
    b.box.radius = r + 18;
  }

  const atlas = acquireFoliageAtlas();
  const material = makeBotanicalMaterial(atlas, {
    lightNear: { value: land.lightNear },
    lightFar: { value: land.lightFar },
    cover5: { value: land.cover },
    reach: { value: mobile ? 1050 : 1750 },
  }, true);

  // 6 tree pools (3 real-branching botanical species x near/far LOD) + 2 ground pools (real fern sprays + granite boulders)
  const caps = mobile ? [220, 150, 120, 2600, 1300, 900] : [780, 520, 400, 12400, 6400, 4600];
  let density = 1;
  const pools = [0, 1, 2, 3, 4, 5].map(idx => {
    const kind = (idx % 3) as 0 | 1 | 2, high = idx < 3;
    const shape = makeTreeVariant(kind, high), cap = caps[idx];
    const g = new THREE.InstancedBufferGeometry();
    g.setIndex(shape.index); for (const k of Object.keys(shape.attributes)) g.setAttribute(k, shape.attributes[k]);
    const place = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    place.setUsage(THREE.DynamicDrawUsage); g.setAttribute("place", place); g.instanceCount = 0;
    const mesh = new THREE.Mesh(g, material);
    mesh.frustumCulled = false; mesh.name = `Sky Rail woodland ${idx}`; mesh.renderOrder = 1; scene.add(mesh);
    return { mesh, place, cap, g };
  });

  const groundCaps = mobile ? [380, 180] : [960, 480];
  const groundPools = [false, true].map((isRock, idx) => {
    const shape = makeGroundProp(isRock), cap = groundCaps[idx];
    const g = new THREE.InstancedBufferGeometry();
    if (shape.index) g.setIndex(shape.index);
    for (const k of Object.keys(shape.attributes)) g.setAttribute(k, shape.attributes[k]);
    const place = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    place.setUsage(THREE.DynamicDrawUsage); g.setAttribute("place", place); g.instanceCount = 0;
    const mesh = new THREE.Mesh(g, material);
    mesh.frustumCulled = false; mesh.name = isRock ? "Sky Rail boulders" : "Sky Rail undergrowth"; mesh.renderOrder = 1; scene.add(mesh);
    return { mesh, place, cap, g };
  });

  const last = new THREE.Vector3(1e9), turn = new THREE.Vector3(), facing = new THREE.Vector3(), wide = new THREE.Frustum(), m = new THREE.Matrix4(), lens = new THREE.PerspectiveCamera();
  const list = [...blocks.values()], order: { b: typeof list[number]; d: number }[] = [], reach = mobile ? 1050 : 1750;
  let lastAspect = 0, lastFov = 0;
  const nearDist = mobile ? 75 : 175;
  const groundDist = mobile ? 120 : 250;

  return {
    count,
    /** Fewer trees when the device cannot keep up (1 = all). */
    setDensity(f: number) { density = f; last.set(1e9, 0, 0); },
    select(camera: THREE.PerspectiveCamera) {
      camera.getWorldDirection(facing);
      if (lastAspect === camera.aspect && camera.fov < lastFov + 4 && last.distanceToSquared(camera.position) < (mobile ? 1296 : 144) && facing.dot(turn) > (mobile ? .96 : .985)) return;
      lastAspect = camera.aspect; lastFov = camera.fov;
      last.copy(camera.position); turn.copy(facing);
      lens.fov = Math.min(150, camera.fov + 24); lens.aspect = camera.aspect * 1.15; lens.near = .1; lens.far = reach; lens.updateProjectionMatrix();
      wide.setFromProjectionMatrix(m.multiplyMatrices(lens.projectionMatrix, camera.matrixWorldInverse));
      order.length = 0;
      for (const b of list) { const d = b.box.center.distanceTo(camera.position) - b.box.radius; if (d < reach && wide.intersectsSphere(b.box)) order.push({ b, d }); }
      order.sort((a, b) => a.d - b.d);
      const n = [0, 0, 0, 0, 0, 0];
      let nShrub = 0, nRock = 0;
      for (const { b, d } of order) {
        const isNear = d < nearDist;
        const isGround = d < groundDist;
        for (let i = b.from; i < b.to; i++) {
          const sp = species[i];
          let slot = isNear ? sp : 3 + sp;
          if (isNear && n[slot] >= pools[slot].cap) slot = 3 + sp;
          if (n[slot] < pools[slot].cap * (slot < 3 ? 1 : density)) {
            const arr = pools[slot].place.array as Float32Array, o = n[slot] * 4, src = i * 4;
            arr[o] = all[src]; arr[o + 1] = all[src + 1]; arr[o + 2] = all[src + 2]; arr[o + 3] = all[src + 3];
            n[slot]++;
          }
          if (isGround) {
            const src = i * 4, wx = all[src], wz = all[src + 2];
            const mod = i % 7;
            if ((mod === 0 || mod === 3) && nShrub < groundPools[0].cap) {
              const ox = Math.sin(i * 1.7) * 5.2, oz = Math.cos(i * 2.3) * 5.2;
              const sx = wx + ox, sz = wz + oz, sy = land.heightAt(sx, sz);
              if (sy > 1.2) {
                const arr = groundPools[0].place.array as Float32Array, o = nShrub * 4;
                arr[o] = sx; arr[o + 1] = sy - .20; arr[o + 2] = sz; arr[o + 3] = 2.6 + (i % 5) * .68;
                nShrub++;
              }
            } else if (mod === 5 && nRock < groundPools[1].cap) {
              const ox = Math.cos(i * 3.1) * 6.5, oz = Math.sin(i * 1.9) * 6.5;
              const rx = wx + ox, rz = wz + oz, ry = land.heightAt(rx, rz);
              if (ry > .8) {
                const arr = groundPools[1].place.array as Float32Array, o = nRock * 4;
                arr[o] = rx; arr[o + 1] = ry - .35; arr[o + 2] = rz; arr[o + 3] = 1.6 + (i % 4) * .72;
                nRock++;
              }
            }
          }
        }
      }
      pools.forEach((v, i) => {
        v.g.instanceCount = n[i]; v.place.clearUpdateRanges();
        if (n[i]) { v.place.addUpdateRange(0, n[i] * 4); v.place.needsUpdate = true; }
        v.mesh.visible = n[i] > 0;
      });
      const gn = [nShrub, nRock];
      groundPools.forEach((v, i) => {
        v.g.instanceCount = gn[i]; v.place.clearUpdateRanges();
        if (gn[i]) { v.place.addUpdateRange(0, gn[i] * 4); v.place.needsUpdate = true; }
        v.mesh.visible = gn[i] > 0;
      });
    },
    dispose() {
      for (const v of [...pools, ...groundPools]) { scene.remove(v.mesh); v.g.dispose(); }
      material.dispose();
      releaseFoliageAtlas();
    },
  };
}
