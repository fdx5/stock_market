import * as THREE from "three";
import { airGlsl, airUniforms } from "./air";
import { landCentre, type Land } from "./land";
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
    const shoots = 11;
    for (let i = 0; i < shoots; i++) {
      const f = i / (shoots - 1);
      const sy = baseY - 26 - f * (baseY - tipY - 46);
      const env = Math.sin(Math.pow(f, .72) * Math.PI * .92 + .14);
      for (const side of [-1, 1]) {
        const len = (39 + 180 * env) * (.75 + .41 * rnd());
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
            const nLen = (9 + 17 * (1 - t * .52)) * (.75 + .45 * rnd());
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
    if (a.distant && r === 1) continue;
    const vCoord = v0 + (v1 - v0) * t;
    for (let c = 0; c < 3; c++) {
      if (a.distant && c === 1) continue;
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
    a.idx.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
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
    // Layered whorls. Lower tips sweep down, new shoots rise above them.
    addWoodBranch(a, 0, -.055, 0, .008, .98, .006, .022, .002, high ? 5 : 2, high ? 6 : 3, .009);
    const tiers = high ? 9 : 6;
    for (let i = 0; i < tiers; i++) {
      const f = i / (tiers - 1), y = .15 + f * .76;
      const count = high ? (i < 6 ? 5 : 4) : 3;
      for (let j = 0; j < count; j++) {
        const angle = i * 2.39996 + j * Math.PI * 2 / count + rnd() * .34;
        const x = Math.cos(angle), z = Math.sin(angle);
        const len = (.37 - .263 * f) * (.84 + .26 * rnd());
        const pitch = -.20 + .69 * f + (rnd() - .5) * .29;
        o.set(x * .008, y + (rnd() - .5) * .063, z * .008);
        d.set(x, pitch, z);
        addBranchCard(a, o, d, len * (high ? .83 : 1.30), len, len * (.24 - .14*f), (rnd()-.5)*1.30, 0, .54);
        if (high && j % 2 === 0) {
          o.addScaledVector(d, .28 * len);
          d.set(x - z * .37, .48 + f * .42, z + x * .37);
          addBranchCard(a, o, d, len * .68, len * .72, len * .13, j === 0 ? .9 : -.72, 0, .56);
        }
      }
    }
    for (let i = 0; i < 3; i++) {
      o.set(.008, .82, .006); d.set(.008, 1, .013);
      addBranchCard(a, o, d, .16, .25, .012, i * Math.PI / 3, 0, .74);
    }
  } else if (kind === 1) {
    // SPECIES 1: REAL WINDSWEPT COASTAL PINE / CEDAR — gnarled leaning trunk + visible spreading limbs + starburst pine needle plumes!
    const lx = .08, lz = -.05;
    addWoodBranch(a, 0, -.07, 0, lx, .82, lz, .040, .010, high ? 5 : 3, high ? 5 : 4, .028);
    const limbs = high ? 7 : 4;
    for (let i = 0; i < limbs; i++) {
      const f = i / Math.max(1, limbs - 1);
      const ang = i * 2.399963 + .5;
      const startY = .24 + .54 * f;
      const reach = (.28 - .09 * f) * (.85 + .30 * rnd());
      const sx = lx * (startY / .82), sz = lz * (startY / .82);
      const ex = sx + Math.cos(ang) * reach, ey = startY + .06 + .06 * f, ez = sz + Math.sin(ang) * reach;
      addWoodBranch(a, sx, startY, sz, ex, ey, ez, .016 * (1 - f * .4), .005, high ? 3 : 1, high ? 5 : 3, .014);
      // Attach crossed multi-angle pine-needle plume cards along each real woody limb!
      const sprays = high ? 5 : 3;
      for (let s = 0; s < sprays; s++) {
        const st = .48 + .46 * (s / (sprays - 1));
        const px = sx + (ex - sx) * st, py = startY + (ey - startY) * st, pz = sz + (ez - sz) * st;
        const sa = ang + (s - (sprays-1)*.5) * .52 + (rnd() - .5) * .25;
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
    addWoodBranch(a, 0, -.08, 0, -.015, .44, .01, .024, .012, high ? 3 : 2, high ? 5 : 4, .016);
    const limbs = high ? 7 : 4;
    for (let i = 0; i < limbs; i++) {
      const ang = (i / limbs) * Math.PI * 2 + .35 + (rnd() - .5) * .28;
      const spread = .20 + .12 * rnd();
      const ey = .62 + .24 * (i % 3) * .5;
      const ex = Math.cos(ang) * spread, ez = Math.sin(ang) * spread;
      addWoodBranch(a, -.01, .34 + (i % 2) * .08, .01, ex, ey, ez, .015, .005, high ? 3 : 1, high ? 5 : 3, .016);
      // Crossed airy broadleaf branch-spray cards framing each real limb!
      const sprays = high ? 6 : 3;
      for (let s = 0; s < sprays; s++) {
        const st = .42 + .58 * (s / Math.max(1, sprays - 1));
        const px = ex * st, py = .36 + (ey - .36) * st, pz = ez * st;
        const sa = ang + (s - (sprays-1)*.5) * .72 + (rnd() - .5) * .35;
        const sLen = (.28 + .10 * rnd()) * (.9 + .18 * st);
        o.set(px, py - .04, pz);
        d.set(Math.cos(sa) * .72, .68 + (rnd() - .5) * .28, Math.sin(sa) * .72);
        addBranchCard(a, o, d, sLen * 1.05, sLen, sLen * .10, (s - (sprays-1)*.5) * .56, 2, .62);
      }
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(a.pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(a.nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(a.uv, 2));
  g.setAttribute("tip", new THREE.Float32BufferAttribute(a.tip, 1));
  g.setAttribute("part", new THREE.Float32BufferAttribute(a.part.map(part => part + (kind + 1) * 4), 1));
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
    const g = raw;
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
      out vec3 wp, wn, lit; out vec2 fuv; out float up, edge, kind, hue, camDist, family;
      void main(){
        float h1 = fract(sin(dot(place.xz, vec2(12.9898, 78.233))) * 43758.5453);
        float h2 = fract(sin(dot(place.xz, vec2(39.346, 11.135))) * 24634.6345);
        float h3 = fract(sin(dot(place.xz, vec2(93.989, 67.345))) * 15731.743);
        float a = h1 * 6.2831853, cs = cos(a), sn = sin(a); mat2 R = mat2(cs, sn, -sn, cs);
        float d = length(place.xyz - eye), grow = 1. - smoothstep(reach * .78, reach, d);
        float species = floor(part * .25);
        kind = part - species * 4.;
        vec3 p = position, n = normal;
        float y = clamp(p.y, 0., 1.);
        float groveTone = sin(place.x * .036 + place.z * .021) * .26 + cos(place.z * .052 - place.x * .014) * .19;
        hue = clamp(.33 + groveTone + .40 * h2, 0., 1.);
        family = species;
        if (kind > 1.5) {
          p *= vec3(.75 + .85 * h2, .62 + .72 * h3, .75 + .85 * fract(h1 * 3.7)) * place.w * grow;
        } else {
          float spread = .83 + .36 * h2;
          float height = .84 + .30 * h3;
          float radius = length(p.xz);
          if (species == 1.) {
            // Columnar silver fir to a wide, low-skirted spruce.
            spread *= .69 + .48 * h3;
            height *= 1.19 - .25 * h3;
            p.y -= radius * (.12 + .25 * h1) * (1. - y);
          } else if (species == 2.) {
            // A tall dune pine or a wind-trained, flat-topped coastal cedar.
            spread *= .86 + h3 * .50;
            p.y -= max(0., y - .43) * h3 * .40;
            p.x += y*y*(.08 + h3 * .24);
          } else if (species == 3.) {
            // Upright birches and spreading, pendant maple crowns.
            spread *= .64 + .57 * h3;
            height *= 1.21 - .44 * h3;
            p.y -= radius * radius * (.20 + .69 * h3);
          }
          p *= vec3(spread, height, spread) * place.w * grow;
          n.y *= spread / height;
          p.xz += (vec2(h2,h1) - .5) * .12 * p.y;
        }
        p.xz = R * p.xz; n.xz = R * n.xz;
        // Move the whole branch first. Add a smaller, faster wave at the tips.
        float phase = clock * 1.18 + place.x * .054 + place.z * .036;
        float gust = .74 + .38 * sin(phase * .38 - clock * .71);
        float wind = gust * (sin(phase) * y + sin(phase * 2.3 + p.x * .79 + p.z) * .24 * tip);
        if (kind < 1.5) p.xz += vec2(.018, .008) * wind * p.y;
        wp = place.xyz + p; wn = normalize(n); fuv = uv; up = y; edge = tip; camDist = d;
        ${hasLandLight ? `
        vec2 q = abs(place.xz - vec2(0., -1280.)); float w = 1. - smoothstep(2380., 2530., max(q.x, q.y));
        lit = bakedLight(place.xz, w) * vec3(1., 1., 0.); lit.b = textureLod(cover5, (place.xz - vec2(0., -1280.)) / 5120. + .5, 0.).b;` : `
        lit = vec3(.92, .95, .35);`}
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.);
      }`,
    fragmentShader: `precision highp float; ${airGlsl}
      uniform sampler2D foliageMap;
      in vec3 wp, wn, lit; in vec2 fuv; in float up, edge, kind, hue, camDist, family; out vec4 o;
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
          float grain = texture(noiseMap, wp.xz * 1.94 + wp.y * .10).r;
          col = vec3(.099,.066,.044) * (.41 + .77 * grain + .48 * g);
          if (family == 3. && hue < .55) {
            float scar = texture(noiseMap, wp.xz*.22 + wp.y*vec2(.1,1.84)).g;
            col = mix(vec3(.11,.08,.065), vec3(.66,.60,.50), smoothstep(.21,.46,scar)) * (.58+.58*g);
          }
        } else {
          // Sample high-res botanical needle/leaf/fern atlas with distance-adaptive mipmap alpha-coverage preservation!
          vec4 tex = texture(foliageMap, fuv);
          float mipBoost = smoothstep(80., 560., camDist) * .092;
          float alphaCut = mix(.52, .27, smoothstep(90., 520., camDist));
          if (tex.a < max(.055, alphaCut - mipBoost)) discard;

          // Recover value independently from the source green pigments. This
          // keeps warm groves from turning muddy under the blue sky light.
          float lum = dot(tex.rgb, vec3(.23, .67, .10));
          vec3 summer = mix(vec3(.037,.165,.145), vec3(.17,.48,.27), hue);
          if (family == 1.) summer = mix(vec3(.042,.13,.135),vec3(.20,.39,.42),hue);
          if (family == 2.) summer = mix(vec3(.043,.18,.148),vec3(.33,.46,.17),hue);
          float autumn = smoothstep(.32,.67,hue) * step(2.5, family);
          vec3 maple = mix(vec3(1.0,.49,.055),vec3(.94,.082,.022),smoothstep(.65,1.,hue));
          vec3 pigment = mix(summer, maple, autumn);
          col = pigment * (.18 + 1.54 * lum + .33 * g);
          float exposed = smoothstep(.04,.85,up + n.y*.21);
          float snow = smoothstep(75., 174., wp.y + (g - .5) * 49. + hue*17.)
              * smoothstep(.07,.67,n.y + (g-.5)*.65) * exposed;
          col = mix(col, vec3(.72,.83,1.) * (.39 + .88*lum), snow * .78);
          leafTip = clamp(edge * .56 + lum * .82, 0., 1.);
          col *= .52 + .48 * exposed;
        }

        // Soft wrap lighting across spherical crown normals + real subsurface moonlight translucency through needles/leaves!
        float ao = mix(.38, 1., smoothstep(0., .85, up)) * mix(.58, 1., leafTip) * (.56 + .44 * lit.g);
        float nl = max(0., dot(n, moonDir) * .78 + .22);
        float back = pow(max(0., dot(normalize(wp - eye), moonDir)), 2.4) * leafTip * (1. - kind);
        float rim = pow(max(0., 1. - abs(dot(n, V))), 2.6) * leafTip * (1. - kind);
        vec3 rimTint = mix(auroraLow, auroraHigh, .24 + .38*hue) * rim * .19 * aurora;
        rimTint += vec3(.92,.38,.12) * dusk * rim * .23;
        vec3 warmBounce = vec3(5.0, 2.35, .82) * lit.b * lit.b * .62 * (1. - up * .65);
        vec3 c = col * (keyLight * lit.r * (nl * 1.38 + back * 1.48) + skyLight(n) * ao * 2.16 + warmBounce) + rimTint * ao;
        // Subsurface amber through the outer leaves, with cool skylight on the shadow side.
        float gold = step(2.5, family) * smoothstep(.32,.67,hue) * (1. - kind);
        c += col * vec3(1.0,.65,.29) * gold * (.29 + .66*leafTip) * ao * (1. - smoothstep(87., 176., wp.y));
        o = vec4(throughAir(c, wp), 1.);
      }`,
  });
}

/** Exported real-branching estate tree mesh for the cliffside residence & terrace planters (replaces old cone trees!). */
export function buildEstateTrees(scene: THREE.Scene, placements: { x: number; y: number; z: number; h: number }[], mobile: boolean) {
  const atlas = acquireFoliageAtlas();
  const shape = makeTreeVariant(1, true);
  const g = new THREE.InstancedBufferGeometry();
  g.setIndex(shape.index);
  for (const k of Object.keys(shape.attributes)) g.setAttribute(k, shape.attributes[k]);
  const arr = new Float32Array(placements.length * 4);
  placements.forEach((p, i) => arr.set([p.x, p.y, p.z, p.h], i * 4));
  g.setAttribute("place", new THREE.InstancedBufferAttribute(arr, 4));
  g.instanceCount = placements.length;
  const mat = makeBotanicalMaterial(atlas, { reach: { value: mobile ? 1050 : 1800 } }, false);
  const mesh = new THREE.Mesh(g, mat);
  const bounds = new THREE.Box3();
  for (const p of placements) {
    const r = p.h * 1.5;
    bounds.expandByPoint(new THREE.Vector3(p.x - r, p.y - r, p.z - r));
    bounds.expandByPoint(new THREE.Vector3(p.x + r, p.y + r, p.z + r));
  }
  g.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere());
  mesh.name = "Sky Rail estate pines"; mesh.renderOrder = 2;
  scene.add(mesh);
  return {
    dispose() { scene.remove(mesh); g.dispose(); mat.dispose(); releaseFoliageAtlas(); },
  };
}

/** Build a stable spatial index after restoring the quantized coordinates.
 * The bake groups trees from the first texel centre, 1.25 m inside the map.
 * A run from the first to the last record for a cell can span unrelated cells. */
export async function indexWoodland(raw: Uint8Array, land: Pick<Land, "heightAt">, signal: AbortSignal) {
  if (!raw.length || raw.length % 5) throw new Error("Incomplete Sky Rail woodland");
  const count = raw.length / 5;
  const bytes = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const all = new Float32Array(count * 4), species = new Uint8Array(count);
  const head = new Int32Array(64 * 64).fill(-1), next = new Int32Array(count);
  const baseX = landCentre.x - 2560, baseZ = landCentre.z - 2560;
  const low = new Float32Array(head.length).fill(Infinity);
  const high = new Float32Array(head.length).fill(-Infinity);
  let deadline = performance.now() + 6;
  for (let i = 0, x = 0, z = 0; i < count; i++) {
    if ((i & 4095) === 0) {
      if (performance.now() >= deadline) {
        await new Promise(r => setTimeout(r));
        deadline = performance.now() + 6;
      }
      signal.throwIfAborted();
    }
    x = (x + bytes.getInt16(i * 2, true)) & 65535;
    z = (z + bytes.getInt16((i + count) * 2, true)) & 65535;
    if (x >= 64000 || z >= 64000) throw new Error("Sky Rail tree outside terrain");
    const wx = x * .08 + baseX, wz = z * .08 + baseZ, y = land.heightAt(wx, wz);
    const h = Math.abs(Math.sin(wx * .137 + wz * .291) * 43758.5453) % 1;
    // Habitat varies over a slope rather than changing independently per tree.
    const grove = .5 + .28 * Math.sin(wx * .031 + wz * .023) + .22 * Math.cos(wz * .054 - wx * .017);
    const shore = y < 48 && h < .18 + .42 * grove;
    species[i] = shore ? 1 : h > (y > 145 ? .88 : .82 - .30 * grove) ? 2 : 0;
    const height = (8.8 + raw[4 * count + i] * (13 / 255)) * (.86 + .16 * grove);
    // Keep the beacon, keeper's house and the revolving light visible.
    const beaconDist2 = (wx + 206)**2 + (wz + 325)**2;
    const clearing = beaconDist2 >= 54*54 ? 1 : Math.max(0, (Math.sqrt(beaconDist2) - 16) / 38);
    const p = i * 4;
    all[p] = wx; all[p+1] = y - .68; all[p+2] = wz; all[p+3] = height * (.045 + .955 * clearing * clearing);
    const cell = Math.floor(z / 1000) * 64 + Math.floor(x / 1000);
    next[i] = head[cell]; head[cell] = i;
    low[cell] = Math.min(low[cell], y - 3);
    high[cell] = Math.max(high[cell], y + height * 1.5);
  }
  const list = [];
  for (let cell = 0; cell < head.length; cell++) {
    if (head[cell] < 0) continue;
    const center = new THREE.Vector3(baseX + (cell % 64) * 80 + 40, (low[cell] + high[cell]) * .5,
      baseZ + Math.floor(cell / 64) * 80 + 40);
    const box = new THREE.Sphere(center, Math.hypot(57, (high[cell] - low[cell]) * .5) + 20);
    list.push({ first: head[cell], box, d: 0 });
  }
  signal.throwIfAborted();
  return { all, species, next, list, count };
}

export async function buildForest(scene: THREE.Scene, land: Land, mobile: boolean, signal: AbortSignal, raw: Uint8Array) {
  const { all, species, next, list, count } = await indexWoodland(raw, land, signal);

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
  const order: typeof list = [], reach = mobile ? 1050 : 1750;
  let lastAspect = 0, lastFov = 0;
  const n = new Uint32Array(6);
  const nearDist = mobile ? 92 : 190;
  const groundDist = mobile ? 120 : 250;

  return {
    count, atlas,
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
      for (const b of list) { const d = b.box.center.distanceTo(camera.position) - b.box.radius; if (d < reach && wide.intersectsSphere(b.box)) { b.d = d; order.push(b); } }
      order.sort((a, b) => a.d - b.d);
      n.fill(0);
      let nShrub = 0, nRock = 0;
      for (const { first, d } of order) {
        const isNear = d < nearDist;
        const isGround = d < groundDist;
        for (let i = first; i !== -1; i = next[i]) {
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
