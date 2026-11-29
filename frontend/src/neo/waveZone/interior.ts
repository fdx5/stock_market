import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { floorScale, heightScale } from './roomDimensions';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

type Bounds = [number, number, number, number];

// Position the seating ensemble deep enough in the lounge (~8.8m from the front glass)
// so a seated viewer takes in the entire LED market map, ocean horizon, and upper window
// all the way to the coffered ceiling in one unobstructed panoramic vista.
const seating = new THREE.Matrix4().makeTranslation(-4, 0, -0.35);
const seatPoint = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyMatrix4(seating);
export const seatedEye = seatPoint(4, 1.62, 1.68);

const seatBounds: Bounds[] = [
  [1.38, 6.74, 1.25, 2.96], [5.37, 6.74, -1.24, 1.25],
  [2.15, 4.76, -.82, .27], [-1.38, .02, -.38, 1.11],
  [6.95, 7.81, 1.02, 1.88],
];
export const furnitureBounds: Bounds[] = [
  ...seatBounds.map(([x0, x1, z0, z1]): Bounds => {
    const corners = [seatPoint(x0, 0, z0), seatPoint(x0, 0, z1), seatPoint(x1, 0, z0), seatPoint(x1, 0, z1)];
    const x = corners.map(p => p.x), z = corners.map(p => p.z);
    return [Math.min(...x), Math.max(...x), Math.min(...z), Math.max(...z)];
  }),
  [8.84, 9.91, -.18, 4.6].map(v => v * floorScale) as Bounds,
  [-7.95, -3.35, 5.26, 5.99].map(v => v * floorScale) as Bounds,
  [8.97, 9.77, -4.6, -2.0].map(v => v * floorScale) as Bounds,
  [8.57, 9.55, -5.61, -4.83].map(v => v * floorScale) as Bounds,
];

type Vec = [number, number, number];
type Material = THREE.Material;
const assetRoot = '/3d/walk/tex/';

function canvasTexture(width: number, height: number, paint: (ctx: CanvasRenderingContext2D) => void, srgb = true) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) paint(ctx);
  const texture = new THREE.CanvasTexture(canvas);
  if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/**
 * Generates a high-resolution PMREM prefiltered architectural environment map
 * representing the actual Wave Zone lounge lighting: cool moonlit ocean windows
 * (-Z / -X), warm perimeter ceiling coves, gallery picture lights, and rich dark walls.
 */
function buildArchitecturalEnvironment(renderer: THREE.WebGLRenderer) {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x0b1018);

  const panel = (color: THREE.Color, w: number, h: number, pos: Vec, rot: Vec) => {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }),
    );
    mesh.position.set(...pos);
    mesh.rotation.set(...rot);
    envScene.add(mesh);
  };

  // Panoramic cool moonlit sky & ocean window portals (-Z front & -X left)
  panel(new THREE.Color(0.32, 0.50, 0.78), 26, 11, [0, 5.5, -13], [0, 0, 0]);
  panel(new THREE.Color(0.55, 0.76, 1.08), 5.5, 4.2, [2.2, 6.2, -12.8], [0, 0, 0]); // moon region
  panel(new THREE.Color(0.14, 0.24, 0.38), 26, 4.5, [0, 1.2, -12.9], [0, 0, 0]); // ocean horizon
  panel(new THREE.Color(0.24, 0.38, 0.62), 18, 11, [-13, 5.5, 0], [0, Math.PI / 2, 0]);

  // Warm architectural interior walls & walnut reflection bounce (+X & +Z)
  panel(new THREE.Color(0.18, 0.13, 0.09), 26, 5.5, [0, 2.5, 13], [0, Math.PI, 0]);
  panel(new THREE.Color(0.20, 0.14, 0.10), 18, 5.5, [13, 2.5, 0], [0, -Math.PI / 2, 0]);

  // Warm linear LED ceiling coves & wall washes (give crisp architectural highlights on bronze/leather/glass!)
  const coveWarm = new THREE.Color(4.4, 2.6, 1.25);
  panel(coveWarm, 22, 0.45, [0, 11.8, 11.8], [Math.PI / 4, Math.PI, 0]);
  panel(coveWarm, 22, 0.45, [0, 11.8, -11.8], [-Math.PI / 4, 0, 0]);
  panel(coveWarm, 16, 0.45, [11.8, 11.8, 0], [0, -Math.PI / 2, Math.PI / 4]);
  panel(new THREE.Color(3.6, 2.1, 1.0), 20, 0.28, [0, 4.8, 12.2], [0, Math.PI, 0]);
  panel(new THREE.Color(3.8, 2.2, 1.05), 15, 0.28, [12.2, 4.8, 0], [0, -Math.PI / 2, 0]);

  // Local warm reading lamp & soffit pool specular accents
  panel(new THREE.Color(6.5, 3.8, 1.7), 1.4, 1.4, [6.2, 2.4, 2.8], [0, -Math.PI / 2, 0]);
  panel(new THREE.Color(4.2, 2.5, 1.2), 2.8, 1.0, [-6.5, 3.2, 11.5], [0, Math.PI, 0]);
  panel(new THREE.Color(0.05, 0.06, 0.08), 28, 28, [0, -0.5, 0], [-Math.PI / 2, 0, 0]); // dark stone floor

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const rt = pmrem.fromScene(envScene, 0.032, 0.1, 60);
  pmrem.dispose();
  envScene.traverse(o => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  });
  rt.texture.name = 'Wave Zone PMREM reflections';
  return rt.texture;
}

/** Procedural satin-brushed directional metal roughness/bump texture for bronze & dark steel. */
function brushedMetalMaps() {
  const rough = canvasTexture(256, 256, ctx => {
    ctx.fillStyle = '#525252';
    ctx.fillRect(0, 0, 256, 256);
    let seed = 4219;
    const rnd = () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed / 4294967296; };
    for (let y = 0; y < 256; y++) {
      const v = Math.round(62 + rnd() * 52);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(0, y, 256, 1);
      for (let k = 0; k < 4; k++) {
        const x = rnd() * 256, w = 24 + rnd() * 90;
        const sv = Math.round(45 + rnd() * 78);
        ctx.fillStyle = `rgba(${sv},${sv},${sv},0.45)`;
        ctx.fillRect(x, y, w, 1);
      }
    }
  }, false);
  rough.wrapS = rough.wrapT = THREE.RepeatWrapping;
  return rough;
}

/** Procedural fine speckled stoneware ceramic bump/roughness map. */
function ceramicStonewareMap() {
  const map = canvasTexture(256, 256, ctx => {
    ctx.fillStyle = '#c8c4bc';
    ctx.fillRect(0, 0, 256, 256);
    let seed = 9913;
    const rnd = () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed / 4294967296; };
    for (let i = 0; i < 4200; i++) {
      const x = rnd() * 256, y = rnd() * 256;
      const r = 0.5 + rnd() * 1.6;
      const dark = rnd() > 0.4;
      ctx.fillStyle = dark ? `rgba(72,66,58,${0.12 + rnd() * 0.25})` : `rgba(244,238,228,${0.12 + rnd() * 0.2})`;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
  }, true);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  return map;
}

/** Procedural architectural coffee-table book cover texture. */
function bookCoverTexture(bg: string, accent: string, title: string, subtitle: string, artStyle: 'arch' | 'wave') {
  return canvasTexture(512, 512, ctx => {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 512, 512);
    // Subtle linen cloth weave texture
    ctx.strokeStyle = 'rgba(255,255,255,0.035)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 512; i += 4) {
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(512, i); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, 512); ctx.stroke();
    }
    // Spine shadow band on left edge
    const grad = ctx.createLinearGradient(0, 0, 44, 0);
    grad.addColorStop(0, 'rgba(0,0,0,0.42)');
    grad.addColorStop(0.6, 'rgba(0,0,0,0.08)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 44, 512);

    // Minimalist embossed frame & graphic motif
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.strokeRect(58, 46, 408, 420);

    if (artStyle === 'arch') {
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.fillRect(96, 178, 332, 204);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(96, 320); ctx.lineTo(428, 320);
      ctx.moveTo(156, 320); ctx.lineTo(156, 214); ctx.lineTo(298, 214); ctx.lineTo(298, 320);
      ctx.moveTo(222, 214); ctx.lineTo(222, 320);
      ctx.stroke();
    } else {
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.8;
      for (let r = 0; r < 5; r++) {
        ctx.beginPath();
        for (let x = 96; x <= 428; x += 6) {
          const t = (x - 96) / 332;
          const y = 248 + r * 24 + Math.sin(t * Math.PI * 2.5 + r * 0.55) * 14;
          if (x === 96) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    }

    ctx.fillStyle = accent;
    ctx.font = '600 28px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText(title, 262, 112);
    ctx.font = '400 15px "Helvetica Neue", sans-serif';
    ctx.globalAlpha = 0.78;
    ctx.fillText(subtitle, 262, 144);
    ctx.fillText('EDITION NO. 04', 262, 434);
  }, true);
}

/**
 * Procedural luxury hand-tufted dark-grey silk-wool plush pile rug (Minotti / Tai Ping aesthetic):
 *  - Abstract organic charcoal & silver-ash painterly tonal cloud pattern (matching docs/wave zone.png)
 *  - Fine directional brushed velvet-wool pile tufts (융) with swirling nap luster & subtle woven weft
 */
function luxuryPlushRugMaps() {
  const size = 1024;
  let seed = 7331;
  const rnd = () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed / 4294967296; };

  // Precompute smooth multi-octave tileable cloud noise for organic abstract tonal marbling & nap direction
  const grid = 64;
  const gNoise = Float32Array.from({ length: grid * grid }, rnd);
  const sampleN = (u: number, v: number, period: number) => {
    const x = u * period, y = v * period;
    const i = Math.floor(x), j = Math.floor(y), m = period - 1;
    const a = x - i, b = y - j;
    const su = a * a * (3 - 2 * a), sv = b * b * (3 - 2 * b);
    const n00 = gNoise[(j & m) * grid + (i & m)];
    const n10 = gNoise[(j & m) * grid + ((i + 1) & m)];
    const n01 = gNoise[((j + 1) & m) * grid + (i & m)];
    const n11 = gNoise[((j + 1) & m) * grid + ((i + 1) & m)];
    return (n00 + (n10 - n00) * su) * (1 - sv) + (n01 + (n11 - n01) * su) * sv;
  };
  const fbm = (u: number, v: number) =>
    sampleN(u, v, 4) * 0.48 + sampleN(u + 0.17, v + 0.31, 8) * 0.28 + sampleN(u + 0.43, v + 0.19, 16) * 0.16 + sampleN(u, v, 32) * 0.08;

  const diff = canvasTexture(size, size, ctx => {
    const img = ctx.createImageData(size, size);
    const data = img.data;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        // Domain-warped organic dark-grey painterly cloud pattern (inspired by concept art rug)
        const wx = fbm(u * 1.1, v * 1.1) - 0.5;
        const wy = fbm(u * 1.1 + 0.37, v * 1.1 + 0.61) - 0.5;
        const cloud = fbm(u * 1.25 + wx * 0.42, v * 1.25 + wy * 0.42);
        const vein = Math.pow(Math.abs(fbm(u * 2.2 - wy * 0.35, v * 2.2 + wx * 0.35) - 0.5) * 2.0, 0.72);
        // Subtle hand-tufted velvet-pile nap shimmer patches + fine wool fiber micro-grain
        const nap = fbm(u * 2.8 + 0.21, v * 2.8 + 0.53);
        const tuftGrain = (rnd() - 0.5) * 14;
        const loomWeft = (Math.sin(y * 1.15) * 0.5 + Math.sin(x * 0.85) * 0.5) * 3.2;

        // Subtle dark border vignette framing the abstract charcoal interior
        const edgeDist = Math.min(u, 1 - u, v, 1 - v);
        const borderTone = Math.min(1, edgeDist / 0.055);
        const borderDarken = 0.78 + 0.22 * borderTone;

        // Deep charcoal graphite (#292a2e) -> smoky silver-ash highlights (#5d6068)
        const pattern = cloud * 0.68 + (1 - vein) * 0.20 + nap * 0.12;
        const baseLuma = (38 + pattern * 54) * borderDarken + tuftGrain + loomWeft;
        const r = THREE.MathUtils.clamp(Math.round(baseLuma * 0.99), 18, 128);
        const g = THREE.MathUtils.clamp(Math.round(baseLuma * 1.00), 19, 130);
        const b = THREE.MathUtils.clamp(Math.round(baseLuma * 1.04), 21, 136);
        const idx = (y * size + x) * 4;
        data[idx] = r;
        data[idx + 1] = g;
        data[idx + 2] = b;
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    // Layer thousands of ultra-fine directional silk-wool pile micro-fibers (융 질감!)
    ctx.lineWidth = 1;
    for (let i = 0; i < 24000; i++) {
      const px = rnd() * size, py = rnd() * size;
      const angle = (fbm(px / size * 2.0, py / size * 2.0) - 0.5) * 2.4 + 0.35;
      const len = 3 + rnd() * 6.5;
      const bright = rnd() > 0.44;
      ctx.strokeStyle = bright
        ? `rgba(175,180,190,${0.045 + rnd() * 0.065})`
        : `rgba(18,19,22,${0.07 + rnd() * 0.09})`;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px + Math.cos(angle) * len, py + Math.sin(angle) * len);
      ctx.stroke();
    }
  }, true);
  diff.wrapS = diff.wrapT = THREE.ClampToEdgeWrapping;

  // Matching anisotropic-feel pile roughness map (brushed silk-wool pools shimmer softly at grazing angles!)
  const rough = canvasTexture(512, 512, ctx => {
    const img = ctx.createImageData(512, 512);
    const data = img.data;
    for (let y = 0; y < 512; y++) {
      const v = y / 512;
      for (let x = 0; x < 512; x++) {
        const u = x / 512;
        const nap = fbm(u * 2.6 + 0.21, v * 2.6 + 0.53);
        const tuft = (rnd() - 0.5) * 24;
        // Plush velvet-wool ranges from silky 0.66 in brushed nap pools to matte 0.94 in upright tufts
        const rv = THREE.MathUtils.clamp(Math.round(172 + (1 - nap) * 62 + tuft), 148, 248);
        const idx = (y * 512 + x) * 4;
        data[idx] = rv;
        data[idx + 1] = rv;
        data[idx + 2] = rv;
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }, false);
  rough.wrapS = rough.wrapT = THREE.ClampToEdgeWrapping;

  return { diff, rough };
}

/** Fine horizontal paper page striations for book edges. */
function bookPagesTexture() {
  const tex = canvasTexture(64, 256, ctx => {
    ctx.fillStyle = '#ddd3c0';
    ctx.fillRect(0, 0, 64, 256);
    for (let y = 0; y < 256; y += 3) {
      ctx.fillStyle = y % 6 === 0 ? 'rgba(90,78,62,0.18)' : 'rgba(255,250,240,0.14)';
      ctx.fillRect(0, y, 64, 1);
    }
  }, true);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

export function buildInterior(scene: THREE.Scene, renderer: THREE.WebGLRenderer, onShadowDirty?: () => void) {
  if (!scene.environment) scene.environment = buildArchitecturalEnvironment(renderer);

  const batches = new Map<Material, THREE.BufferGeometry[]>();
  const shadowCasters = new Set<Material>();
  const shadowReceivers = new Set<Material>();
  const textureLoader = new THREE.TextureLoader();

  const texture = (file: string, color: boolean) => {
    const t = textureLoader.load(assetRoot + file + '.webp');
    if (color) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    return t;
  };
  const mat = (color: THREE.ColorRepresentation, roughness = .5, metalness = 0) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness });

  const brushedRough = brushedMetalMaps();
  const stonewareDiff = ceramicStonewareMap();
  const plushRugMaps = luxuryPlushRugMaps();
  const pageTex = bookPagesTexture();

  // ================= FULL PBR ARCHITECTURAL & FURNITURE MATERIALS =================
  const walnutArm = texture('smoked_walnut_veneer_arm', false);
  const veneer = new THREE.MeshPhysicalMaterial({
    color: '#b29b88',
    map: texture('smoked_walnut_veneer_diff', true),
    normalMap: texture('smoked_walnut_veneer_nor', false),
    normalScale: new THREE.Vector2(.36, .36),
    roughnessMap: walnutArm,
    aoMap: walnutArm,
    aoMapIntensity: .68,
    roughness: .66,
    clearcoat: .15,
    clearcoatRoughness: .44,
    envMapIntensity: .78,
  });

  const leatherArm = texture('brown_leather_arm', false);
  const leather = new THREE.MeshPhysicalMaterial({
    color: '#4e3d33',
    map: texture('brown_leather_diff', true),
    normalMap: texture('brown_leather_nor', false),
    roughnessMap: leatherArm,
    aoMap: leatherArm,
    aoMapIntensity: .82,
    normalScale: new THREE.Vector2(.58, .58),
    roughness: .66,
    clearcoat: .22,
    clearcoatRoughness: .35,
    sheen: .24,
    sheenColor: new THREE.Color('#4a392f'),
    sheenRoughness: .65,
    envMapIntensity: 1.05,
  });

  const seam = new THREE.MeshStandardMaterial({
    color: '#2c2019',
    roughness: .52,
    metalness: .05,
    normalMap: leather.normalMap,
    normalScale: new THREE.Vector2(.25, .25),
  });
  const thread = mat('#645348', .74);

  const linenArm = texture('rough_linen_arm', false);
  const cloth = new THREE.MeshPhysicalMaterial({
    color: '#b2a492',
    map: texture('rough_linen_diff', true),
    normalMap: texture('rough_linen_nor', false),
    roughnessMap: linenArm,
    aoMap: linenArm,
    aoMapIntensity: .65,
    normalScale: new THREE.Vector2(.55, .55),
    roughness: .92,
    sheen: .48,
    sheenColor: new THREE.Color('#d2c7b8'),
    sheenRoughness: .82,
    envMapIntensity: .38,
  });

  const velvetArm = texture('velour_velvet_arm', false);
  const velvetSlate = new THREE.MeshPhysicalMaterial({
    color: '#4c5968',
    map: texture('velour_velvet_diff', true),
    normalMap: texture('velour_velvet_nor', false),
    roughnessMap: velvetArm,
    aoMap: velvetArm,
    aoMapIntensity: .72,
    normalScale: new THREE.Vector2(.42, .42),
    roughness: .92,
    sheen: .92,
    sheenColor: new THREE.Color('#8ba0b8'),
    sheenRoughness: .52,
    envMapIntensity: .42,
  });

  const velvetEspresso = new THREE.MeshPhysicalMaterial({
    color: '#6e5749',
    map: velvetSlate.map,
    normalMap: velvetSlate.normalMap,
    roughnessMap: velvetArm,
    aoMap: velvetArm,
    aoMapIntensity: .72,
    normalScale: new THREE.Vector2(.42, .42),
    roughness: .92,
    sheen: .86,
    sheenColor: new THREE.Color('#b69882'),
    sheenRoughness: .56,
    envMapIntensity: .42,
  });

  // Deep dark-grey patterned luxury silk-wool plush pile rug (융 질감 + 은은한 먹색 마블링, matching docs/wave zone.png!)
  const velvetPileNor = texture('velour_velvet_nor', false);
  const rug = new THREE.MeshPhysicalMaterial({
    color: '#c8ccd4',
    map: plushRugMaps.diff,
    normalMap: velvetPileNor,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: plushRugMaps.rough,
    roughness: .92,
    metalness: .02,
    sheen: 1.0,
    sheenColor: new THREE.Color('#c2c8d4'),
    sheenRoughness: .46,
    envMapIntensity: .42,
  });

  const throwFabric = new THREE.MeshPhysicalMaterial({
    color: '#ddd4c6',
    map: cloth.map,
    normalMap: cloth.normalMap,
    roughnessMap: linenArm,
    aoMap: linenArm,
    aoMapIntensity: .72,
    normalScale: new THREE.Vector2(.78, .78),
    roughness: .95,
    sheen: .82,
    sheenColor: new THREE.Color('#f4ede2'),
    sheenRoughness: .72,
    envMapIntensity: .36,
    side: THREE.DoubleSide,
  });

  const boundEdge = new THREE.MeshPhysicalMaterial({
    color: '#26282c',
    normalMap: velvetPileNor,
    normalScale: new THREE.Vector2(.85, .85),
    roughness: .90,
    sheen: .85,
    sheenColor: new THREE.Color('#6f747e'),
    sheenRoughness: .55,
  });

  // ambientCG Marble 016 (CC0)
  const stoneAsset = (name: string, srgb = false) => {
    const map = textureLoader.load('/3d/wave-zone/' + name + '.webp');
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = 8;
    if (srgb) map.colorSpace = THREE.SRGBColorSpace;
    return map;
  };
  const stoneColor = stoneAsset('marble-color', true);
  const stoneRoughness = stoneAsset('marble-roughness');
  const floor = new THREE.MeshPhysicalMaterial({
    map: stoneColor,
    roughnessMap: stoneRoughness,
    normalMap: stoneAsset('marble-normal'),
    color: '#a29894',
    normalScale: new THREE.Vector2(.32, .32),
    roughness: .82,
    clearcoat: .14,
    clearcoatRoughness: .28,
    envMapIntensity: .55,
  });

  // Refined architectural board-formed concrete (warmer mid-tone so upper cove wash glows like concept art!)
  const concreteArm = texture('smooth_concrete_floor_arm', false);
  const concrete = new THREE.MeshStandardMaterial({
    color: '#aca79d',
    map: texture('smooth_concrete_floor_diff', true),
    normalMap: texture('smooth_concrete_floor_nor', false),
    roughnessMap: concreteArm,
    aoMap: concreteArm,
    aoMapIntensity: .75,
    normalScale: new THREE.Vector2(.46, .46),
    roughness: .84,
    envMapIntensity: .46,
  });

  const dark = new THREE.MeshStandardMaterial({
    color: '#25282c',
    roughness: .34,
    metalness: .74,
    roughnessMap: brushedRough,
    bumpMap: brushedRough,
    bumpScale: .003,
    envMapIntensity: .95,
  });

  const bronze = new THREE.MeshPhysicalMaterial({
    color: '#ba956b',
    roughness: .30,
    metalness: .88,
    roughnessMap: brushedRough,
    bumpMap: brushedRough,
    bumpScale: .004,
    clearcoat: .12,
    clearcoatRoughness: .32,
    envMapIntensity: 1.15,
  });

  const darkBronze = new THREE.MeshPhysicalMaterial({
    color: '#5a4939',
    roughness: .34,
    metalness: .84,
    roughnessMap: brushedRough,
    bumpMap: brushedRough,
    bumpScale: .0035,
    envMapIntensity: 1.0,
  });

  const stoneware = new THREE.MeshStandardMaterial({
    color: '#ddd0bc',
    map: stonewareDiff,
    bumpMap: stonewareDiff,
    bumpScale: .008,
    roughness: .76,
    metalness: .02,
    envMapIntensity: .45,
  });

  const darkCeramic = new THREE.MeshStandardMaterial({
    color: '#2d2b2a',
    map: stonewareDiff,
    bumpMap: stonewareDiff,
    bumpScale: .010,
    roughness: .64,
    metalness: .05,
    envMapIntensity: .58,
  });

  const paperPages = new THREE.MeshStandardMaterial({
    color: '#e2d7c2',
    map: pageTex,
    roughness: .88,
    envMapIntensity: .25,
  });

  const bookCoverA = new THREE.MeshStandardMaterial({
    map: bookCoverTexture('#22262c', '#c9b18a', 'COASTAL', 'MONOLITHS & SPACE', 'arch'),
    roughness: .74,
    envMapIntensity: .38,
  });
  const bookCoverB = new THREE.MeshStandardMaterial({
    map: bookCoverTexture('#cfc3b0', '#3d342a', 'NOCTURNE', 'OCEANIC ARCHITECTURE', 'wave'),
    roughness: .78,
    envMapIntensity: .34,
  });

  const black = mat('#222124', .46, .12);
  const amber = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 1.48, .72) });
  const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(4.5, 2.85, 1.55) });
  const frostedDiffuser = new THREE.MeshStandardMaterial({
    color: '#ffecd0',
    emissive: new THREE.Color(1.0, .64, .30),
    emissiveIntensity: 1.45,
    roughness: .45,
  });

  const marble = new THREE.MeshPhysicalMaterial({
    color: '#8f847a',
    map: stoneColor,
    roughnessMap: stoneRoughness,
    normalMap: floor.normalMap,
    normalScale: new THREE.Vector2(.22, .22),
    roughness: .30,
    metalness: .02,
    clearcoat: .36,
    clearcoatRoughness: .16,
    envMapIntensity: 1.05,
  });

  // Register shadow roles cleanly
  for (const m of [veneer, leather, cloth, velvetSlate, velvetEspresso, throwFabric, bronze, darkBronze, stoneware, darkCeramic, marble, dark, black, bookCoverA, bookCoverB, paperPages]) {
    shadowCasters.add(m);
    shadowReceivers.add(m);
  }
  for (const m of [floor, rug, boundEdge, concrete, seam, thread]) {
    shadowReceivers.add(m);
  }

  const obj = new THREE.Object3D();
  const shellScale = new THREE.Matrix4().makeScale(floorScale, heightScale, floorScale);
  let buildingSeating = false;

  function add(material: Material, g: THREE.BufferGeometry, pos: Vec, rotation: Vec = [0, 0, 0], uv: [number, number] = [1, 1]) {
    obj.position.set(...pos);
    obj.rotation.set(...rotation);
    obj.updateMatrix();
    g.applyMatrix4(obj.matrix);
    g.applyMatrix4(buildingSeating ? seating : shellScale);
    const result = g.index ? g.toNonIndexed() : g;
    const attr = result.getAttribute('uv');
    if (attr && (uv[0] !== 1 || uv[1] !== 1)) {
      for (let i = 0; i < attr.count; i++) attr.setXY(i, attr.getX(i) * uv[0], attr.getY(i) * uv[1]);
    }
    const group = batches.get(material);
    if (group) group.push(result);
    else batches.set(material, [result]);
    if (result !== g) g.dispose();
  }
  function box(m: Material, p: Vec, size: Vec, radius = 0, rot: Vec = [0, 0, 0], uv: [number, number] = [1, 1]) {
    const geo = radius ? new RoundedBoxGeometry(...size, 4, radius) : new THREE.BoxGeometry(...size);
    add(m, geo, p, rot, uv);
  }
  function cylinder(m: Material, p: Vec, top: number, base: number, h: number, sides = 32, rot: Vec = [0, 0, 0]) {
    add(m, new THREE.CylinderGeometry(top, base, h, sides), p, rot);
  }
  function path(m: Material, points: THREE.Vector3[], radius: number, closed = false, radialSegs = 8) {
    const curve = new THREE.CatmullRomCurve3(points, closed, 'centripetal');
    add(m, new THREE.TubeGeometry(curve, Math.max(16, points.length * 3), radius, radialSegs, closed), [0, 0, 0]);
  }

  // Subtle ambient contact shadows (much softer and tighter than before, working together with real shadows!)
  const radialTexture = canvasTexture(128, 128, ctx => {
    const gradient = ctx.createRadialGradient(64, 64, 8, 64, 64, 64);
    gradient.addColorStop(0, 'rgba(0,0,0,.62)');
    gradient.addColorStop(.55, 'rgba(0,0,0,.38)');
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gradient; ctx.fillRect(0, 0, 128, 128);
  });
  const shadow = new THREE.MeshBasicMaterial({ map: radialTexture, transparent: true, depthWrite: false, toneMapped: false });
  function groundShadow(x: number, z: number, w: number, d: number, height = .008) {
    add(shadow, new THREE.PlaneGeometry(w, d), [x, height, z], [-Math.PI / 2, 0, 0]);
  }

  // ================= ARCHITECTURAL SHELL =================
  box(black, [0, -.11, 0], [20.3, .20, 12.3]);
  // Individual honed dark-marble floor slabs with narrow recessed dark grout joints
  for (let row = 0; row < 6; row++) for (let col = 0; col < 8; col++) {
    const x = -8.88125 + col * 2.5375, z = -5.125 + row * 2.05;
    const offset = ((row * 11 + col * 7) % 13) / 24;
    const slab = new THREE.BoxGeometry(2.531, .016, 2.044);
    const uv = slab.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) {
      const u = uv.getX(i), v = uv.getY(i);
      uv.setXY(i, offset + ((row + col) % 2 ? 1 - u : u) * .55, .31 + v * .46 + offset * .53);
    }
    add(floor, slab, [x, -.008, z]);
  }

  // Recessed linear architectural HVAC slot diffuser along the panoramic glass perimeter
  box(black, [0, .002, -5.82], [19.8, .005, .14]);
  box(black, [-9.82, .002, 0], [.14, .005, 11.7]);
  for (let i = -3; i <= 3; i += 2) {
    box(dark, [0, .004, -5.82 + i * .017], [19.75, .004, .008]);
    box(dark, [-9.82 + i * .017, .004, 0], [.008, .004, 11.65]);
  }

  const top = 12.67;
  const crossbar = 6.36;
  box(concrete, [0, top + .16, 0], [20.35, .3, 12.25], 0, [0, 0, 0], [6.5, 4.5]);

  // Monumental full-height structural curtain-wall steel fin mullions (deep 0.44m profile like concept art!)
  for (const x of [-10, -5.45, 5.45, 10]) {
    box(dark, [x, top / 2, -6.04], [.112, top, .24], .006);
    // Deep inward-projecting structural architectural fin emphasizing soaring 14m verticality
    box(dark, [x, top / 2, -5.84], [.054, top, .28], .005);
    box(darkBronze, [x, top / 2, -5.695], [.030, top, .022], .004);
  }
  for (const z of [-2, 2, 6]) {
    box(dark, [-10.03, top / 2, z], [.24, top, .110], .006);
    box(dark, [-9.83, top / 2, z], [.28, top, .054], .005);
    box(darkBronze, [-9.685, top / 2, z], [.022, top, .030], .004);
  }
  for (const y of [.034, crossbar, top - .035]) {
    box(dark, [0, y, -6.04], [20.12, .068, .15], .005);
    box(darkBronze, [0, y, -5.96], [20.08, .022, .020], .003);
    box(dark, [-10.03, y, 0], [.15, .076, 12.12], .005);
    box(darkBronze, [-9.95, y, 0], [.020, .024, 12.08], .003);
  }

  // Low-iron architectural glazing: custom physical Fresnel shader so interior
  // PointLights never stamp fake glowing specular orbs onto the night sky/ocean.
  const glass = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    vertexShader: `
      varying vec3 vWorldPos, vWorldNormal;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `
      varying vec3 vWorldPos, vWorldNormal;
      void main() {
        vec3 V = normalize(cameraPosition - vWorldPos);
        float ndv = abs(dot(normalize(vWorldNormal), V));
        float fresnel = pow(1. - ndv, 4.2);
        // Subtle cool architectural edge reflection + faint warm interior bounce
        vec3 tint = mix(vec3(.08, .12, .16), vec3(.22, .18, .14), smoothstep(.0, 7., vWorldPos.y) * .45);
        float alpha = .018 + .115 * fresnel;
        gl_FragColor = vec4(tint, alpha);
      }`,
  });
  add(glass, new THREE.PlaneGeometry(19.94, top - .08), [0, top / 2, -6.009]);
  add(glass, new THREE.PlaneGeometry(12, top - .08), [-10, top / 2, 0], [0, Math.PI / 2, 0]);

  // Shadow-gap backing behind individually bookmatched vertical smoked-walnut wall panels
  box(black, [10.09, top / 2, 0], [.18, top + .04, 12.18]);
  box(black, [0, top / 2, 6.09], [20.18, top + .04, .18]);

  function timberPanel(position: Vec, size: Vec, index: number, longWall: boolean) {
    const geometry = new RoundedBoxGeometry(...size, 2, .005);
    const uv = geometry.getAttribute('uv'), vertices = geometry.getAttribute('position');
    const flip = index % 2 === 0 ? 1 : -1;
    for (let i = 0; i < uv.count; i++) {
      const horizontal = longWall ? vertices.getZ(i) : vertices.getX(i);
      const vertical = vertices.getY(i);
      // True vertical architectural walnut veneer grain with bookmatched mirror rhythm
      uv.setXY(
        i,
        .24 + vertical * .26 + .08 * Math.sin(index * 1.47),
        .50 + flip * horizontal * .62 + .17 * Math.sin(index * 2.31),
      );
    }
    add(veneer, geometry, position);
  }
  for (let i = 0; i < 15; i++) timberPanel([9.978, 1.63, -5.6 + i * .8], [.058, 3.21, .786], i, true);
  for (let i = 0; i < 20; i++) timberPanel([-9.5 + i, 1.63, 5.978], [.986, 3.21, .058], i, false);
  // Subtle bronze base skirting reveal along the timber walls
  box(darkBronze, [9.94, .035, 0], [.024, .07, 12.0]);
  box(darkBronze, [0, .035, 5.94], [20.0, .07, .024]);

  // Bookmatched dark veined marble frieze band above the walnut wainscot
  for (let i = 0; i < 5; i++) {
    box(marble, [9.97, 4.36, -4.8 + i * 2.4], [.11, 2.12, 2.384], .006, [0, (i % 2) * Math.PI, 0], [.55 + .07 * i, .72 + .08 * i]);
  }
  for (let i = 0; i < 7; i++) {
    box(marble, [-8.57 + i * 2.856, 4.36, 5.94], [2.838, 2.12, .11], .006, [0, (i % 2) * Math.PI, 0], [.83 + i * .04, .73 + i * .05]);
  }

  // Board-formed / architectural concrete upper gallery panels with vertical bronze structural pilasters
  for (let i = 0; i < 4; i++) {
    box(concrete, [10.0, 9.08, -4.5 + i * 3.0], [.13, 7.10, 2.975], .006, [0, 0, 0], [1.4, 3.2]);
  }
  for (let i = 0; i < 6; i++) {
    box(concrete, [-8.33 + i * 3.333, 9.08, 5.98], [3.31, 7.10, .12], .006, [0, 0, 0], [1.5, 3.2]);
  }
  // Full-height unbroken vertical bronze architectural fins anchoring floor-to-ceiling scale
  for (const z of [-5.98, -2.99, 0.0, 2.99, 5.98]) {
    box(darkBronze, [9.91, top / 2, z], [.06, top - .1, .036], .004);
  }
  for (const x of [-6.66, -3.33, 0.0, 3.33, 6.66]) {
    box(darkBronze, [x, top / 2, 5.91], [.036, top - .1, .06], .004);
  }
  // Upper architectural concrete beam ledge & right-side marble-trimmed floating gallery soffit
  box(concrete, [0, 6.44, 4.80], [20.14, .23, 2.45], .012, [0, 0, 0], [6, 1.2]);
  box(darkBronze, [0, 6.33, 3.58], [20.10, .024, .03], .004);
  box(concrete, [8.65, 3.66, .95], [2.64, .33, 9.68], .018, [0, 0, 0], [1.6, 4.2]);
  box(marble, [7.33, 3.89, .95], [.072, .45, 9.69], .012, [0, 0, 0], [1.2, 2.4]);
  box(darkBronze, [7.29, 3.665, .95], [.022, .03, 9.68], .004);

  // Soft warm architectural cove light wash gradients
  const washTexture = canvasTexture(8, 128, ctx => {
    const gradient = ctx.createLinearGradient(0, 0, 0, 128);
    gradient.addColorStop(0, 'rgba(255,192,118,.34)');
    gradient.addColorStop(.18, 'rgba(255,180,98,.15)');
    gradient.addColorStop(.54, 'rgba(255,148,72,.042)');
    gradient.addColorStop(1, 'rgba(255,126,42,0)');
    ctx.fillStyle = gradient; ctx.fillRect(0, 0, 8, 128);
  });
  const wash = new THREE.MeshBasicMaterial({ map: washTexture, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  for (const [y, h] of [[3.27, 1.35], [6.38, 1.15], [12.35, 3.6]]) {
    box(amber, [0, y, 5.884], [20.02, .018, .026]);
    box(amber, [9.91, y, 0], [.026, .018, 12]);
    add(wash, new THREE.PlaneGeometry(20, h), [0, y - h / 2, 5.88], [0, Math.PI, 0]);
    add(wash, new THREE.PlaneGeometry(12, h), [9.905, y - h / 2, 0], [0, -Math.PI / 2, 0]);
  }
  const tieHole = mat('#3e3b3d', .88, .15);
  // Subtle architectural formwork tie-holes on the upper board-formed concrete gallery walls (concept art motif!)
  for (let i = 0; i < 4; i++) {
    const cz = -4.5 + i * 3.0;
    for (const dy of [7.6, 9.6, 11.4]) for (const dz of [-.95, .95]) {
      cylinder(tieHole, [9.93, dy, cz + dz], .022, .022, .010, 10, [0, 0, Math.PI / 2]);
    }
  }
  for (let i = 0; i < 6; i++) {
    const cx = -8.33 + i * 3.333;
    for (const dy of [7.6, 9.6, 11.4]) for (const dx of [-1.05, 1.05]) {
      cylinder(tieHole, [cx + dx, dy, 5.915], .022, .022, .010, 10, [Math.PI / 2, 0, 0]);
    }
  }

  // Bronze-revealed ceiling tray with concealed warm perimeter lighting
  for (const z of [-5.44, 5.44]) {
    box(concrete, [0, top - .301, z], [20.05, .34, 1.1], .014, [0, 0, 0], [9, 1]);
    box(bronze, [0, top - .28, z * .905], [19.99, .031, .023], .004);
    box(amber, [0, top - .126, z * .901], [19.97, .011, .015], .004);
    add(wash, new THREE.PlaneGeometry(19.95, .67), [0, top - .04, z * .866], [Math.PI / 2, 0, 0]);
  }
  for (const x of [-9.47, 9.47]) {
    box(concrete, [x, top - .301, 0], [1.02, .33, 9.78], .014, [0, 0, 0], [1, 5]);
    box(bronze, [x * .944, top - .28, 0], [.032, .04, 9.76], .005);
    box(amber, [x * .942, top - .126, 0], [.019, .016, 9.79], .003);
  }
  for (let x = 0; x < 5; x++) for (let z = 0; z < 4; z++) {
    const px = -7.1 + x * 3.55, pz = -3.59 + z * 2.39;
    box(concrete, [px, top - .025, pz], [3.535, .059, 2.378], .005, [0, 0, 0], [1.8, 1.2]);
    for (const dx of [-1.34, 1.34]) for (const dz of [-.86, .86]) {
      cylinder(tieHole, [px + dx, top - .057, pz + dz], .017, .017, .006, 12);
    }
  }

  // Monumental deep poured-concrete transverse ceiling coffer beams + architectural track bars
  // (strong overhead perspective lines dramatize the 14m double-height volume!)
  for (const bx of [-5.45, 0.0, 5.45]) {
    box(concrete, [bx, top - .28, 0], [.36, .48, 10.6], .012, [0, 0, 0], [.4, 5.0]);
    box(darkBronze, [bx, top - .525, 0], [.20, .022, 10.4], .004);
    box(amber, [bx, top - .538, 0], [.024, .010, 9.8], .002);
  }
  // Sleek suspended architectural spotlight rail near the right gallery ceiling (from concept art!)
  box(dark, [5.8, top - .58, -1.2], [.045, .045, 8.8], .004);
  for (let i = 0; i < 6; i++) {
    const sz = -4.6 + i * 1.4;
    cylinder(dark, [5.8, top - .69, sz], .042, .042, .14, 14, [.22, 0, -.32]);
    cylinder(glow, [5.82, top - .75, sz + .015], .028, .028, .012, 12, [.22, 0, -.32]);
  }

  // Sculptural cascading penthouse chandelier descending from the 14m ceiling down over the lounge
  // (graceful slender cables & warm glowing fluted glass cylinders accentuate the soaring atrium void!)
  const pendantOriginX = -0.35;
  const pendantOriginZ = 0.05;
  cylinder(darkBronze, [pendantOriginX, top - .06, pendantOriginZ], 1.35, 1.35, .06, 40);
  const pendantDrops: [number, number, number, number][] = [
    [0.00, 0.00, 6.95, .72],
    [-0.62, -0.38, 7.65, .58],
    [0.68, -0.30, 7.45, .64],
    [-0.45, 0.56, 8.15, .54],
    [0.52, 0.58, 7.85, .60],
    [-1.08, 0.14, 8.65, .48],
    [1.06, 0.18, 8.40, .52],
    [0.10, -0.82, 8.35, .50],
    [-0.12, 0.96, 8.85, .46],
    [0.86, -0.78, 9.05, .44],
    [-0.86, -0.72, 8.90, .46],
  ];
  for (const [ox, oz, tipY, tubeH] of pendantDrops) {
    const px = pendantOriginX + ox, pz = pendantOriginZ + oz;
    const cableTop = top - .08;
    const cableBot = tipY + tubeH * .5;
    const cableLen = Math.max(.2, cableTop - cableBot);
    // Ultra-slender bronze suspension wire dropping 4m-6m down through the atrium
    cylinder(darkBronze, [px, cableBot + cableLen * .5, pz], .005, .005, cableLen, 6);
    // Brushed bronze upper socket sleeve
    cylinder(bronze, [px, tipY + tubeH * .38, pz], .038, .038, tubeH * .32, 18);
    // Warm glowing frosted crystal light cylinder
    cylinder(frostedDiffuser, [px, tipY - tubeH * .06, pz], .034, .032, tubeH * .58, 18);
    // Crisp bronze lower end cap
    cylinder(bronze, [px, tipY - tubeH * .38, pz], .035, .028, .042, 16);
  }

  // Sculpted luxury architectural volumetric light beams (NaN-safe additive Fresnel cones = 0 extra lights!)
  const beamMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(1.0, 0.78, 0.50) },
      uOpacity: { value: 0.068 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalW, vViewDir;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormalW = mat3(modelMatrix) * normal;
        vViewDir = cameraPosition - wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalW, vViewDir;
      void main() {
        float nLen = max(0.0001, length(vNormalW));
        float vLen = max(0.0001, length(vViewDir));
        float ndv = clamp(abs(dot(vNormalW / nLen, vViewDir / vLen)), 0.0001, 1.0);
        float edge = pow(ndv, 1.85);
        float uvY = clamp(vUv.y, 0.0001, 1.0);
        float vertical = smoothstep(0.0, 0.30, uvY) * pow(uvY, 1.50);
        float alpha = clamp(edge * vertical * uOpacity, 0.0, 0.20);
        if (alpha < 0.002) discard;
        gl_FragColor = vec4(uColor, alpha);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });

  // Soft gallery volumetric light shafts grazing down from the 4 soffit downlights & 3 ceiling track spots
  const beamGeos: THREE.BufferGeometry[] = [];
  const addLightCone = (topPos: Vec, targetPos: Vec, rTop: number, rBot: number) => {
    const start = new THREE.Vector3(topPos[0] * floorScale, topPos[1] * heightScale, topPos[2] * floorScale);
    const end = new THREE.Vector3(targetPos[0] * floorScale, targetPos[1] * heightScale, targetPos[2] * floorScale);
    const dir = new THREE.Vector3().subVectors(end, start);
    const len = dir.length();
    const cone = new THREE.CylinderGeometry(rTop, rBot, len, 20, 1, true);
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir.clone().normalize());
    const mid = start.clone().addScaledVector(dir, 0.5);
    cone.applyQuaternion(quat);
    cone.translate(mid.x, mid.y, mid.z);
    beamGeos.push(cone.index ? cone.toNonIndexed() : cone);
  };
  // Right soffit downlight cones bathing the walnut credenza & gallery wall
  for (const z of [-3.09, -.51, 2.07, 4.65]) {
    addLightCone([8.50, 3.45, z], [9.15, .55, z], .055, .95);
  }
  // Dramatic museum-grade ceiling track spotlight shafts angling down onto Starry Night, whale & credenza
  addLightCone([5.82, top - .74, -4.6], [9.1, .95, -5.2], .05, 1.35);
  addLightCone([5.82, top - .74, -3.2], [9.7, 2.1, -3.28], .05, 1.55);
  addLightCone([5.82, top - .74, -0.4], [9.4, 1.8, 1.4], .05, 1.65);
  // Subtle cathedral-like central chandelier aura shaft descending softly over the marble coffee table
  addLightCone([pendantOriginX, 7.6, pendantOriginZ], [-0.4, 0.6, -0.5], .85, 3.1);
  const mergedBeams = mergeGeometries(beamGeos)!;
  beamGeos.forEach(g => g.dispose());
  const beamMesh = new THREE.Mesh(mergedBeams, beamMat);
  beamMesh.renderOrder = 2;
  scene.add(beamMesh);

  for (const z of [-3.09, -.51, 2.07, 4.65]) {
    cylinder(dark, [8.50, 3.489, z], .092, .092, .042);
    cylinder(darkBronze, [8.50, 3.468, z], .068, .058, .016);
    cylinder(glow, [8.50, 3.464, z], .040, .040, .007);
  }
  box(amber, [7.281, 3.599, .95], [.022, .017, 9.54]);

  // ================= LOUNGE SEATING ZONE =================
  buildingSeating = true;

  // Hand-tufted dark-grey patterned luxury silk-wool plush pile rug (safe bevel radius + 1:1 non-tiled abstract pattern!)
  box(rug, [3.51, .024, .75], [7.84, .042, 4.78], .014, [0, 0, 0], [1, 1]);
  for (const x of [-.38, 7.40]) box(boundEdge, [x, .034, .75], [.056, .018, 4.78], .006, [0, 0, 0], [1, 5.2]);
  for (const z of [-1.62, 3.12]) box(boundEdge, [3.51, .034, z], [7.84, .018, .056], .006, [0, 0, 0], [7.5, 1]);

  const rugY = .045;
  groundShadow(4, 2.08, 5.6, 1.95, rugY);
  groundShadow(6.05, .62, 1.52, 2.38, rugY);
  groundShadow(3.43, -.28, 2.85, 1.35, rugY);
  groundShadow(-.68, .35, 1.18, 1.18, .006); // tighter, subtle chair contact shadow

  /**
   * Sculpted relaxed-luxury leather cushion with organic gravity sit-sag,
   * asymmetric corner leather creases, subtle blind-tuft dimple, recessed welt piping,
   * and double-needle saddle stitching.
   */
  function cushion(
    m: Material,
    p: Vec,
    size: Vec,
    tilt = 0,
    yaw = 0,
    piping = false,
    seed = 0,
  ) {
    const [w, h, d] = size;
    const g = new THREE.SphereGeometry(1, 64, 32);
    const positions = g.getAttribute('position');
    const flat = (n: number, exponent: number) => Math.sign(n) * Math.pow(Math.abs(n), exponent);
    const isBack = d < h;
    for (let i = 0; i < positions.count; i++) {
      const sx = positions.getX(i), sy = positions.getY(i), sz = positions.getZ(i);
      const nx = flat(sx, .24), ny = flat(sy, .33), nz = flat(sz, .28);
      const axis = isBack ? ny : nz;
      const corner = Math.abs(nx) ** 4 * Math.abs(axis) ** 4;

      // Multi-frequency organic corner gathers & leather tension wrinkles
      const wrinkle = corner * (
        .0065 * Math.sin(nx * 23 - axis * 9 + seed * 1.7)
        + .0032 * Math.sin(nx * 47 + axis * 19 + seed * 3.1)
        + .0020 * Math.cos(nx * 14 + axis * 27)
      );
      const center = (1 - nx * nx) * (1 - axis * axis);

      // Subtle natural seat-center sit-sag & back-cushion blind-tuft pull dimple
      const r2 = nx * nx * 2.1 + axis * axis * 2.4;
      const tuftDimple = isBack
        ? -.013 * Math.exp(-r2 * 4.8) * (sz < 0 ? 1 : 0.25)
        : -.009 * Math.exp(-r2 * 1.6) * (sy > 0 ? 1 : 0.0);

      // Gentle gravity belly swell near lower face of back cushions
      const gravitySlouch = isBack ? .012 * Math.max(0, -ny) * (1 - nx * nx) : 0;
      const crown = .034 * center + wrinkle + tuftDimple + gravitySlouch;

      // Natural slight inward pinch right at the piping seam edge
      const seamPinch = 1. - .014 * Math.exp(-Math.pow((isBack ? Math.abs(nz) : Math.abs(ny)) - .84, 2) * 45.);
      positions.setXYZ(
        i,
        nx * (w / 2) * seamPinch,
        ny * (h / 2 + (isBack ? 0 : crown)),
        nz * (d / 2 + (isBack ? crown : 0)),
      );
    }
    g.computeVertexNormals();
    add(m, g, p, [tilt, yaw, 0], [3.6, 2.8]);

    // Saddle topstitching along the front face perimeter of leather back cushions
    if (isBack && m === leather) {
      const rot = new THREE.Euler(tilt, yaw, 0);
      const origin = new THREE.Vector3(...p);
      const vertices: number[] = [], normals: number[] = [], uvs: number[] = [];
      const n = 264;
      const point = (step: number, inset: number) => {
        const a = (step / n) * Math.PI * 2, u = flat(Math.cos(a), .38), v = flat(Math.sin(a), .38);
        const px = .905 * u, py = .895 * v;
        const z = (Math.max(0, 1 - Math.abs(px) ** (2 / .24) - Math.abs(py) ** (2 / .33))) ** (.28 / 2);
        return new THREE.Vector3(px * (w / 2 - inset), py * (h / 2 - inset), -z * (d / 2 + .033 * (1 - px * px) * (1 - py * py)) - .0045)
          .applyEuler(rot).add(origin);
      };
      for (let k = 0; k < n; k++) {
        const a = point(k, 0), b = point(k + .52, 0), c = point(k, .0042), e = point(k + .52, .0042);
        for (const v of [a, c, b, b, c, e]) {
          vertices.push(v.x, v.y, v.z); normals.push(0, 0, -1); uvs.push(0, 0);
        }
      }
      const stitches = new THREE.BufferGeometry();
      stitches.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
      stitches.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
      stitches.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      add(thread, stitches, [0, 0, 0]);
    }

    if (!piping) return;
    const euler = new THREE.Euler(tilt, yaw, 0);
    const center = new THREE.Vector3(...p);
    // Double perimeter welt piping (both upper and lower bullnose edges of seat cushions)
    for (const yMul of [.23, -.21]) {
      const points: THREE.Vector3[] = [];
      for (let i = 0; i < 56; i++) {
        const a = (i / 56) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
        points.push(new THREE.Vector3(
          Math.sign(c) * Math.pow(Math.abs(c), .20) * (w / 2 - .010),
          yMul * h,
          Math.sign(s) * Math.pow(Math.abs(s), .20) * (d / 2 - .010),
        ).applyEuler(euler).add(center));
      }
      path(seam, points, .0065, true, 7);
    }
  }

  // Architectural walnut & dark-bronze raised sofa plinth with tapered knife legs + recessed toe-kick warm LED!
  box(veneer, [4, .195, 2.14], [5.10, .062, 1.54], .014, [0, 0, 0], [3.8, 1]);
  box(darkBronze, [4, .155, 2.14], [4.94, .030, 1.38], .008);
  box(amber, [4, .142, 1.46], [4.76, .009, .014]);
  add(wash, new THREE.PlaneGeometry(4.95, .62), [4, rugY + .004, 1.18], [-Math.PI / 2, 0, Math.PI]);
  for (const lx of [1.66, 3.22, 4.78, 6.34]) {
    for (const lz of [1.54, 2.74]) {
      cylinder(darkBronze, [lx, .085, lz], .024, .015, .13, 14);
    }
  }
  box(leather, [4, .322, 2.14], [5.16, .245, 1.59], .075, [0, 0, 0], [4.2, 1.5]);
  box(leather, [4, .705, 2.79], [5.06, .84, .31], .105, [.07, 0, 0], [4.0, 2.0]);

  // Sculpted bolstered armrests
  for (const [idx, x] of [[0, 1.56], [1, 6.44]] as const) {
    cushion(leather, [x, .655, 2.09], [.35, .64, 1.67], 0, 0, false, idx + 1);
  }
  for (let i = 0; i < 4; i++) {
    const x = 2.27 + i * 1.15;
    cushion(leather, [x, .520, 1.995], [1.132, .222, 1.18], .018, 0, true, i * 1.9);
    cushion(leather, [x, .942, 2.55], [1.125, .754, .295], .18, 0, false, i * 2.3 + 5);
  }

  // Chaise section with raised walnut & bronze architectural leg frame
  box(veneer, [6.01, .195, .08], [1.22, .062, 2.58], .014, [0, 0, 0], [1, 2.2]);
  box(darkBronze, [6.01, .155, .08], [1.12, .030, 2.46], .008);
  for (const lx of [5.52, 6.50]) {
    for (const lz of [-1.06, 1.16]) {
      cylinder(darkBronze, [lx, .085, lz], .024, .015, .13, 14);
    }
  }
  box(leather, [6.01, .314, .07], [1.27, .242, 2.64], .078, [0, 0, 0], [1.6, 3.0]);
  for (const [idx, z] of [[0, -.565], [1, .732]] as const) {
    cushion(leather, [6.00, .526, z], [1.22, .232, 1.286], .017, 0, true, idx * 3.1 + 11);
    cushion(leather, [6.61, .930, z], [1.265, .726, .272], .14, -Math.PI / 2, false, idx * 2.7 + 15);
  }
  box(leather, [6.643, .692, .07], [.294, .835, 2.63], .102, [0, .025, -.067], [1.2, 2.4]);

  // Casually draped cashmere/linen throw blanket cleanly clearing the chaise cushion crown!
  {
    const segU = 44, segV = 40;
    const clothGeo = new THREE.BufferGeometry();
    const verts: number[] = [], uvs: number[] = [], indices: number[] = [];
    for (let iv = 0; iv <= segV; iv++) {
      const v = iv / segV; // 0 = across top of chaise, 1 = cascading down front edge
      for (let iu = 0; iu <= segU; iu++) {
        const u = iu / segU;
        const wSpan = 0.84 + 0.05 * Math.sin(v * Math.PI);
        const xLocal = (u - 0.5) * wSpan;
        // Match cushion lateral crown arch across xLocal so the fabric hugs cleanly above the leather
        const nxNorm = Math.min(1, Math.abs(xLocal) / 0.58);
        const crownFollow = 0.022 * (1 - nxNorm * nxNorm);
        let y: number, z: number;
        if (v < 0.54) {
          const t = v / 0.54;
          z = -0.30 - t * 0.90;
          // Sit cleanly above the cushion crown (~0.678 max) and gently slope toward the front bullnose
          y = 0.678 + crownFollow + 0.014 * Math.sin(t * Math.PI) - 0.018 * Math.pow(t, 3.2);
        } else {
          const t = (v - 0.54) / 0.46;
          const arc = Math.min(1, t * 2.1);
          const drop = Math.max(0, t - 0.24) / 0.76;
          z = -1.20 - 0.095 * Math.sin(arc * Math.PI * 0.5) - 0.012 * Math.sin(u * 13 + t * 3.5);
          y = 0.660 + crownFollow * (1 - arc * .7) - 0.072 * (1 - Math.cos(arc * Math.PI * 0.5)) - drop * 0.37;
        }
        const drapeFold = (0.011 * Math.sin(u * 17 + v * 4.0) + 0.006 * Math.cos(u * 29 - v * 6.5)) * (0.3 + 0.7 * v);
        const x = 5.98 + xLocal + 0.03 * Math.sin(v * 2.8) + drapeFold * 0.45;
        verts.push(x, y + Math.abs(drapeFold) * (v < 0.54 ? 0.65 : 0.2), z + drapeFold * (v >= 0.54 ? 0.9 : 0.25));
        uvs.push(u * 2.8, v * 3.8);
      }
    }
    for (let iv = 0; iv < segV; iv++) {
      for (let iu = 0; iu < segU; iu++) {
        const a = iv * (segU + 1) + iu, b = a + 1, c = a + segU + 1, d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
    clothGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    clothGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    clothGeo.setIndex(indices);
    clothGeo.computeVertexNormals();
    add(throwFabric, clothGeo, [0, 0, 0]);
  }

  // 4 layered luxury throw pillows (plump gravity-slouched corners + diagonal creases + stitched welting)
  function pillow(m: Material, trimMat: Material, p: Vec, scale: number, roll: number, yaw: number, tilt = .26, seed = 0) {
    const g = new THREE.SphereGeometry(1, 48, 30);
    const v = g.getAttribute('position');
    const power = (a: number, n: number) => Math.sign(a) * Math.abs(a) ** n;
    for (let i = 0; i < v.count; i++) {
      const u = power(v.getX(i), .44), y = power(v.getY(i), .44), d = v.getZ(i);
      const pinch = Math.abs(u * y);
      const slouch = Math.max(0, -y) * .045 * (1 - u * u);
      const fold = (Math.sin((u - y) * 26 + seed) * .028 + Math.cos((u + y) * 18 - seed) * .014) * pinch * pinch;
      const px = u * scale * (.48 + .09 * y * y);
      const py = y * scale * (.47 + .09 * u * u) - slouch * scale * .35;
      const pz = power(d, .74) * (.21 - .12 * pinch + fold + slouch) * scale;
      v.setXYZ(i, px, py, pz);
    }
    g.computeVertexNormals();
    add(m, g, p, [tilt, yaw, roll], [2.2, 1.8]);

    // Contrast perimeter piped welt around each throw pillow
    const euler = new THREE.Euler(tilt, yaw, roll);
    const origin = new THREE.Vector3(...p);
    const rimPts: THREE.Vector3[] = [];
    for (let i = 0; i < 44; i++) {
      const a = (i / 44) * Math.PI * 2;
      const u = power(Math.cos(a), .44), y = power(Math.sin(a), .44);
      rimPts.push(new THREE.Vector3(
        u * scale * (.48 + .09 * y * y),
        y * scale * (.47 + .09 * u * u),
        0,
      ).applyEuler(euler).add(origin));
    }
    path(trimMat, rimPts, .0065, true, 6);
  }
  pillow(velvetSlate, seam, [1.96, .89, 2.30], .64, -.16, -.28, .28, 0.5);
  pillow(throwFabric, cloth, [2.36, .84, 2.18], .52, .12, .22, .32, 2.1);
  pillow(velvetEspresso, seam, [6.04, .89, 2.26], .66, .18, .24, .26, 4.2);
  pillow(cloth, velvetEspresso, [6.29, .84, .82], .56, -.10, -Math.PI / 2 + .18, .44, 6.4);

  // ================= ARCHITECTURAL COFFEE TABLE & TABLETOP PROPS =================
  // Twin fluted smoked-walnut sculptural pedestals + dark-bronze shadow reveal + chamfered marble top
  for (const tx of [2.78, 4.08]) {
    cylinder(veneer, [tx, .215, -.28], .27, .29, .36, 36);
    cylinder(darkBronze, [tx, .042, -.28], .30, .305, .024, 36);
    for (let f = 0; f < 24; f++) {
      const a = (f / 24) * Math.PI * 2;
      cylinder(veneer, [tx + Math.cos(a) * .282, .215, -.28 + Math.sin(a) * .282], .014, .015, .34, 8);
    }
  }
  box(darkBronze, [3.43, .412, -.28], [2.44, .036, .98], .012);
  box(bronze, [3.43, .438, -.28], [2.52, .016, 1.03], .006);
  box(marble, [3.43, .498, -.28], [2.62, .106, 1.10], .024, [0, 0, 0], [1.45, .85]);

  // Stacked architectural art books with custom CanvasTexture covers & striated paper page blocks
  const bookSpecs = [
    { cover: bookCoverA, y: .552, angle: -.11, w: .56, h: .048, d: .38, x: 2.76, z: -.24 },
    { cover: bookCoverB, y: .606, angle: .14, w: .48, h: .040, d: .33, x: 2.80, z: -.26 },
  ];
  for (const b of bookSpecs) {
    box(paperPages, [b.x, b.y + b.h * .5 + .005, b.z], [b.w - .022, b.h, b.d - .022], .003, [0, b.angle, 0], [1, 1.2]);
    // Front & back covers + spine
    box(b.cover, [b.x, b.y + .005, b.z], [b.w, .009, b.d], .004, [0, b.angle, 0]);
    box(b.cover, [b.x, b.y + b.h + .009, b.z], [b.w, .009, b.d], .004, [0, b.angle, 0]);
    const cosA = Math.cos(b.angle), sinA = Math.sin(b.angle);
    box(b.cover, [b.x - (b.w * .5 - .005) * cosA, b.y + b.h * .5 + .007, b.z + (b.w * .5 - .005) * sinA], [.012, b.h + .016, b.d], .004, [0, b.angle, 0]);
  }

  // Sculptural solid-bottomed satin brushed-bronze centerpiece bowl (fixed r=0 solid bottom!)
  const bowlProfile = [
    [0.0, 0.0], [0.105, 0.0], [0.125, 0.010], [0.178, 0.036], [0.228, 0.095],
    [0.236, 0.118], [0.228, 0.123], [0.216, 0.114], [0.168, 0.052], [0.102, 0.024], [0.0, 0.020],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  add(bronze, new THREE.LatheGeometry(bowlProfile, 56), [3.95, .551, -.31]);

  // Heavy-base crystal rocks glass with translucent amber whisky & sparkling ice cube
  const crystalGlass = new THREE.MeshPhysicalMaterial({
    color: '#dcecf5',
    roughness: .04,
    metalness: .08,
    clearcoat: 1.0,
    clearcoatRoughness: .02,
    opacity: .26,
    transparent: true,
    depthWrite: false,
    envMapIntensity: 2.2,
    side: THREE.DoubleSide,
  });
  const whiskyMat = new THREE.MeshPhysicalMaterial({
    color: '#b84b10',
    emissive: new THREE.Color('#3b1502'),
    emissiveIntensity: .65,
    roughness: .06,
    metalness: .02,
    clearcoat: 1.0,
    clearcoatRoughness: .04,
    opacity: .86,
    transparent: true,
    envMapIntensity: 1.4,
  });
  const iceMat = new THREE.MeshPhysicalMaterial({
    color: '#eef8ff',
    roughness: .10,
    metalness: .05,
    clearcoat: 1.0,
    clearcoatRoughness: .06,
    opacity: .62,
    transparent: true,
    envMapIntensity: 1.8,
  });
  const tumblerProfile = [
    [0.0, 0.0], [0.052, 0.0], [0.056, 0.004], [0.064, 0.102], [0.064, 0.107],
    [0.059, 0.108], [0.058, 0.101], [0.050, 0.024], [0.0, 0.022],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const glassMesh = new THREE.Mesh(new THREE.LatheGeometry(tumblerProfile, 40), crystalGlass);
  glassMesh.position.copy(seatPoint(4.38, .552, -.46));
  glassMesh.renderOrder = 2;
  scene.add(glassMesh);

  const drinkMesh = new THREE.Mesh(new THREE.CylinderGeometry(.054, .049, .036, 36), whiskyMat);
  drinkMesh.position.copy(seatPoint(4.38, .592, -.46));
  drinkMesh.renderOrder = 1;
  scene.add(drinkMesh);

  const iceMesh = new THREE.Mesh(new RoundedBoxGeometry(.032, .028, .032, 3, .005), iceMat);
  iceMesh.position.copy(seatPoint(4.375, .600, -.462));
  iceMesh.rotation.set(.24, .58, -.19);
  iceMesh.renderOrder = 1;
  scene.add(iceMesh);

  // Hand-thrown stoneware scented candle with warm glowing flickering flame on coffee table
  const candleBase = [
    [0.0, 0.0], [0.058, 0.0], [0.064, 0.015], [0.066, 0.088], [0.062, 0.092],
    [0.054, 0.092], [0.052, 0.072], [0.0, 0.072],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  add(darkCeramic, new THREE.LatheGeometry(candleBase, 32), [3.54, .551, -.14]);
  cylinder(stoneware, [3.54, .622, -.14], .051, .051, .008, 24); // warm wax pool
  const flameMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4.2, 2.15, 0.65) });
  const flameGeo = new THREE.SphereGeometry(.008, 14, 12);
  flameGeo.scale(.72, 2.15, .72);
  const candleFlame = new THREE.Mesh(flameGeo, flameMat);
  const candleWorld = seatPoint(3.54, .646, -.14);
  candleFlame.position.copy(candleWorld);
  scene.add(candleFlame);

  const candleLight = new THREE.PointLight(0xffa452, 2.4, 3.5, 2);
  candleLight.position.set(candleWorld.x, candleWorld.y + .06, candleWorld.z);
  scene.add(candleLight);

  // Fluted bronze & marble side table with iconic glowing frosted-glass orb lamp (concept art signature!)
  const orbGlass = new THREE.MeshPhysicalMaterial({
    color: '#ffe6c4',
    emissive: new THREE.Color(1.0, .66, .32),
    emissiveIntensity: 1.55,
    roughness: .28,
    metalness: 0,
    clearcoat: .85,
    clearcoatRoughness: .12,
    envMapIntensity: 1.1,
  });
  cylinder(darkBronze, [7.38, .29, 1.45], .255, .31, .54, 40);
  for (let i = 0; i < 36; i++) {
    const a = (i * Math.PI) / 18;
    cylinder(bronze, [7.38 + Math.cos(a) * .276, .29, 1.45 + Math.sin(a) * .276], .012, .012, .52, 8);
  }
  cylinder(marble, [7.38, .588, 1.45], .43, .423, .058, 48);
  // Sculptural bronze collar & luminous hand-blown frosted glass orb lamp
  cylinder(bronze, [7.38, .635, 1.45], .095, .115, .036, 32);
  add(orbGlass, new THREE.SphereGeometry(.175, 36, 28), [7.38, .805, 1.45]);
  groundShadow(7.38, 1.45, 1.05, 1.05, rugY);

  // Two sculptural Italian-designer architectural floor lamps (veined marble plinth + sweeping bronze arch + spun dome & opal glass orb!)
  function floorLamp(x: number, z: number, yaw = 0) {
    const dirX = Math.sin(yaw), dirZ = Math.cos(yaw);

    // 1. Heavy sculpted Nero Marquina veined marble cylindrical plinth base + satin bronze reveal & knurled collar
    cylinder(darkBronze, [x, .012, z], .178, .185, .024, 40);
    cylinder(marble, [x, .118, z], .156, .168, .195, 44);
    cylinder(bronze, [x, .222, z], .160, .160, .018, 40);
    cylinder(darkBronze, [x, .262, z], .038, .052, .068, 28);
    cylinder(bronze, [x, .302, z], .028, .034, .018, 24);

    // 2. Graceful sweeping architectural arched stem (smooth CatmullRom curve rising 1.94m & cantilevering elegantly)
    const reach = .48;
    const archPts = [
      new THREE.Vector3(x, .30, z),
      new THREE.Vector3(x + dirX * .02, 1.05, z + dirZ * .02),
      new THREE.Vector3(x + dirX * .09, 1.56, z + dirZ * .09),
      new THREE.Vector3(x + dirX * .24, 1.86, z + dirZ * .24),
      new THREE.Vector3(x + dirX * .40, 1.94, z + dirZ * .40),
      new THREE.Vector3(x + dirX * reach, 1.87, z + dirZ * reach),
    ];
    path(darkBronze, archPts, .0125, false, 14);
    // Satin brushed-brass architectural accent sleeve rings along the stem
    cylinder(bronze, [x + dirX * .02, 1.06, z + dirZ * .02], .0175, .0175, .055, 20);
    cylinder(bronze, [x + dirX * .09, 1.56, z + dirZ * .09], .0165, .0165, .036, 20, [dirZ * .26, 0, -dirX * .26]);

    // 3. Sculptural spun-bronze cantilevered shade dome + warm brass finial + hand-blown frosted opal glass diffuser orb
    const sx = x + dirX * reach, sz = z + dirZ * reach;
    cylinder(bronze, [sx, 1.855, sz], .028, .042, .055, 28); // finial suspension collar
    const shadeProfile = [
      [0.0, 0.165], [0.044, 0.162], [0.095, 0.145], [0.162, 0.106], [0.214, 0.048],
      [0.232, 0.008], [0.224, 0.0], [0.205, 0.036], [0.152, 0.092], [0.088, 0.128], [0.0, 0.142],
    ].map(([r, y]) => new THREE.Vector2(r, y));
    add(darkBronze, new THREE.LatheGeometry(shadeProfile, 48), [sx, 1.68, sz]);
    // Satin brushed-brass luminous inner accent rim around lower shade edge
    cylinder(bronze, [sx, 1.686, sz], .228, .225, .014, 48);
    // Warm glowing hand-blown frosted opal-glass diffuser orb nested inside the spun dome
    const bulbGeo = new THREE.SphereGeometry(.096, 32, 24);
    bulbGeo.scale(1.08, .82, 1.08);
    add(orbGlass, bulbGeo, [sx, 1.715, sz]);
    // Subtle downward golden light glow on the floor directly beneath the shade
    groundShadow(x, z, .52, .52, .006);
  }
  floorLamp(.45, 2.38, 1.95);
  floorLamp(7.42, -1.15, -1.05);

  // Mushroom reading lamp helper for the rear console
  function lamp(x: number, topY: number, z: number, scale: number) {
    cylinder(bronze, [x, topY + .022 * scale, z], .142 * scale, .162 * scale, .044 * scale, 40);
    cylinder(bronze, [x, topY + .19 * scale, z], .022 * scale, .034 * scale, .34 * scale, 24);
    cylinder(frostedDiffuser, [x, topY + .362 * scale, z], .214 * scale, .195 * scale, .022 * scale, 36);
    const dome = new THREE.SphereGeometry(.238 * scale, 44, 18, 0, Math.PI * 2, 0, Math.PI / 2);
    dome.scale(1, .64, 1);
    add(bronze, dome, [x, topY + .368 * scale, z]);
    cylinder(darkBronze, [x, topY + .522 * scale, z], .026 * scale, .030 * scale, .012 * scale, 20);
  }

  buildingSeating = false;

  // ================= CREDENZA, WALL RELIEF & GALLERY ART =================
  box(veneer, [9.43, .49, 2.2], [.89, .76, 4.72], .024, [0, 0, 0], [1.4, 3.6]);
  box(darkBronze, [9.41, .07, 2.2], [.82, .12, 4.58], .01);
  // Floating warm toe-kick accent LED strip beneath the walnut credenza & rear console
  box(amber, [8.995, .075, 2.2], [.014, .010, 4.42]);
  add(wash, new THREE.PlaneGeometry(4.65, .72), [8.64, .009, 2.2], [-Math.PI / 2, 0, -Math.PI / 2]);
  box(marble, [9.39, .919, 2.2], [1.01, .095, 4.79], .020, [0, 0, 0], [1.1, 3.2]);
  for (let i = 0; i < 4; i++) box(bronze, [8.973, .64, .54 + i * 1.12], [.026, .022, .31], .005);

  // Parametric bronze acoustic wave relief sculpture along the walnut wall
  for (let i = 0; i < 95; i++) {
    const t = i / 94;
    const envelope = Math.sin(Math.PI * t) ** .65;
    const height = .05 + envelope * (.27 + .54 * Math.pow(Math.sin(6.7 * t + .5), 2));
    const center = 2.08 + envelope * (.20 * Math.sin(10 * t) + .13 * Math.sin(17 * t));
    box(bronze, [9.87, center, -.1 + 4.65 * t], [.062, height, .020], .004);
  }

  // Museum-framed gallery paintings with linen matboard, canvas texture, and brass picture lights
  function framedArt(file: string, x: number, y: number, z: number, w: number, h: number, side: boolean) {
    const matboard = new THREE.MeshStandardMaterial({
      color: '#63523e',
      map: cloth.map,
      normalMap: cloth.normalMap,
      normalScale: new THREE.Vector2(.22, .22),
      roughness: .82,
    });
    const art = new THREE.MeshStandardMaterial({
      roughness: .74,
      envMapIntensity: .28,
      emissive: 0xffffff,
      emissiveIntensity: .14,
      normalMap: cloth.normalMap,
      normalScale: new THREE.Vector2(.14, .14),
    });
    art.map = textureLoader.load('/3d/exchange-floor/art/' + file + '-1k.webp');
    art.map.colorSpace = THREE.SRGBColorSpace;
    art.map.anisotropy = 8;
    art.emissiveMap = art.map;
    const rot: Vec = [0, side ? -Math.PI / 2 : Math.PI, 0];
    // Outer shadow-box brass frame
    box(bronze, [x, y, z], [w + .18, h + .18, .072], .014, rot);
    box(darkBronze, [x - (side ? .025 : 0), y, z - (side ? 0 : .025)], [w + .10, h + .10, .052], .006, rot);
    box(matboard, [x - (side ? .048 : 0), y, z - (side ? 0 : .048)], [w + .064, h + .064, .03], .005, rot);
    add(art, new THREE.PlaneGeometry(w, h), [x - (side ? .068 : 0), y, z - (side ? 0 : .068)], rot);
    // Physical sculptural brass picture-light bar & mounting arm
    box(bronze, [x - (side ? .16 : 0), y + h * .5 + .18, z - (side ? 0 : .16)], [w * .58, .026, .042], .008, rot);
    box(amber, [x - (side ? .165 : 0), y + h * .5 + .166, z - (side ? 0 : .165)], [w * .54, .010, .022], .003, rot);
    for (const armOff of [-w * .18, w * .18]) {
      const ax = side ? x - .08 : x + armOff;
      const az = side ? z + armOff : z - .08;
      box(bronze, [ax, y + h * .5 + .18, az], [side ? .16 : .018, .018, side ? .018 : .16], .004);
    }
    add(wash, new THREE.PlaneGeometry(w + .18, h + .50), [x - (side ? .072 : 0), y, z - (side ? 0 : .072)], rot);
  }
  framedArt('starry-night', 9.907, 2.16, -3.28, 2.3, 1.82, true);
  framedArt('water-lilies', 3.22, 1.93, 5.898, 2.8, 1.43, false);

  // Gallery bench beneath Starry Night
  box(veneer, [9.34, .44, -3.32], [.78, .14, 2.48], .032, [0, 0, 0], [1, 2.2]);
  cushion(cloth, [9.34, .585, -3.32], [.74, .185, 2.44], 0, 0, false, 21);
  for (const dz of [-1.06, 1.06]) box(bronze, [9.34, .22, -3.32 + dz], [.54, .43, .062], .018);

  // Bronze whale sculptural pedestal
  box(darkBronze, [9.06, .44, -5.22], [.91, .88, .72], .024);
  box(marble, [9.06, .895, -5.22], [.94, .068, .76], .014);
  groundShadow(9.06, -5.22, 1.32, 1.04, .006);

  // ================= REAR CONSOLE & GALLERY BOOKSHELF ALCOVE =================
  box(darkBronze, [-5.65, .42, 5.63], [4.6, .71, .68], .024);
  box(marble, [-5.65, .81, 5.62], [4.65, .09, .75], .022, [0, 0, 0], [2.4, .8]);
  lamp(-7.28, .86, 5.6, 1.35);

  const vaseShape = [[0, 0], [.115, 0], [.14, .04], [.162, .155], [.138, .255], [.082, .305], [.060, .382], [.068, .404], [.054, .404], [.050, .375]];
  add(stoneware, new THREE.LatheGeometry(vaseShape.map(([r, y]) => new THREE.Vector2(r, y)), 44), [-4.54, .862, 5.62]);

  // Stacked art books on rear console
  for (let i = 0; i < 3; i++) {
    box(i % 2 ? bookCoverB : bookCoverA, [-5.72, .884 + i * .058, 5.59], [.66, .052, .38], .007, [0, .07 - i * .06, 0]);
  }

  // Recessed walnut alcove gallery
  box(black, [-5.66, 1.94, 5.89], [4.66, 2.06, .09]);
  for (const x of [-7.95, -3.37]) box(veneer, [x, 1.94, 5.66], [.085, 2.11, .49], .008);
  for (const y of [1.70, 2.95]) {
    box(veneer, [-5.66, y, 5.66], [4.65, .085, .49], .008, [0, 0, 0], [3.5, 1]);
    box(amber, [-5.66, y - .048, 5.57], [4.45, .009, .016]);
  }

  // Varied textured art books + leaning volumes on shelf
  const bookWidths = [.105, .058, .082, .088, .054, .115, .068, .078, .062];
  let bookX = -7.56;
  for (let i = 0; i < bookWidths.length; i++) {
    const w = bookWidths[i], h = .31 + .082 * Math.sin(i * 2.3 + .4);
    const matPick = i % 3 === 1 ? cloth : i % 3 === 2 ? bookCoverA : stoneware;
    box(matPick, [bookX + w / 2, 1.746 + h / 2, 5.68], [w, h, .27], .005);
    box(bronze, [bookX + w / 2, 1.82 + (i % 2) * .06, 5.543], [w * .62, .009, .004]);
    bookX += w + .007;
  }
  // Leaning bookend volume
  box(bookCoverB, [bookX + .09, 1.91, 5.67], [.062, .34, .26], .005, [0, 0, .24]);

  // Tall sculptural matte-black ceramic vessel with organic curving bronze botanical branches
  const tallVase = new THREE.LatheGeometry(vaseShape.map(([r, y]) => new THREE.Vector2(r * 1.15, y * 1.48)), 44);
  add(darkCeramic, tallVase, [-5.05, 1.745, 5.66]);
  for (let i = 0; i < 6; i++) {
    const x = -5.05, z = 5.66;
    const tip = .19 * Math.sin(i * 2.1 + .3), h = .34 + .14 * Math.cos(i * 1.3);
    const zCurve = -.07 - .04 * Math.sin(i * 1.7);
    path(bronze, [
      new THREE.Vector3(x, 2.29, z),
      new THREE.Vector3(x + tip * .38, 2.29 + h * .52, z + zCurve * .4),
      new THREE.Vector3(x + tip, 2.29 + h, z + zCurve),
    ], .0038, false, 6);
    for (let j = 1; j <= 4; j++) {
      const g = new THREE.SphereGeometry(1, 10, 8);
      g.scale(.046, .009, .022);
      const t = j / 4.4;
      add(bronze, g, [x + tip * t + .022 * (j % 2 ? 1 : -1), 2.29 + h * t, z + zCurve * t], [.18, .28 * (j % 2 ? 1 : -1), .55 * (j % 2 ? 1 : -1)]);
    }
  }

  // Suspended walnut acoustic soffit canopy over the right gallery
  box(veneer, [9.12, 5.94, .15], [1.67, .15, 9.8], .018, [0, 0, 0], [1.5, 4.5]);
  box(darkBronze, [8.29, 5.94, .15], [.03, .155, 9.81], .005);
  box(amber, [8.31, 5.875, .15], [.016, .012, 9.62]);
  for (let i = 0; i < 5; i++) {
    cylinder(dark, [9.0, 5.862, -3.8 + i * 1.9], .062, .062, .016);
    cylinder(glow, [9.0, 5.855, -3.8 + i * 1.9], .040, .040, .010);
  }

  // ================= SCULPTED LUXURY ARCHITECTURAL LIGHTING (CONSOLIDATED FOR 60 FPS!) =================
  // Consolidating 8 flat omnidirectional PointLights -> 2 sculpted museum SpotLights + 4 surgical PointLights
  // dramatically improves chiaroscuro luxury depth AND cuts per-pixel PBR light evaluation overhead!

  // 1. Hero Chandelier Down-Spot: warm 2700K pool sculpted onto marble coffee table, leather sofa & wool rug
  const chandelierSpot = new THREE.SpotLight(0xffca8e, 82, 24, 0.94, 0.78, 1.55);
  chandelierSpot.position.set(pendantOriginX * floorScale, 8.2 * heightScale, pendantOriginZ * floorScale);
  chandelierSpot.target.position.copy(seatPoint(3.9, 0.45, 0.65));
  scene.add(chandelierSpot, chandelierSpot.target);

  // 2. Right Gallery Museum Track Spot: grazes Starry Night, bronze wave relief, credenza & bronze whale
  const gallerySpot = new THREE.SpotLight(0xffcf98, 92, 24, 0.82, 0.74, 1.55);
  gallerySpot.position.set(5.8 * floorScale, 11.4 * heightScale, -1.6 * floorScale);
  gallerySpot.target.position.set(9.8 * floorScale, 2.1 * heightScale, -2.1 * floorScale);
  scene.add(gallerySpot, gallerySpot.target);

  // 3. Intimate Frosted Glass Orb Reading Lamp (static-cached 1024px soft shadow)
  const readingLampPos = seatPoint(7.38, 0.94, 1.45);
  const readingLight = new THREE.PointLight(0xffb46a, 20, 13, 2);
  readingLight.position.copy(readingLampPos);
  readingLight.castShadow = true;
  readingLight.shadow.mapSize.set(1024, 1024);
  readingLight.shadow.bias = -0.0012;
  readingLight.shadow.normalBias = 0.03;
  readingLight.shadow.radius = 4;
  scene.add(readingLight);

  // 4. Upper Board-Formed Concrete Cove Wash: sweeps 14m upper concrete & transverse coffer beams
  const upperConcreteWash = new THREE.PointLight(0xffbe7c, 62, 25, 1.75);
  upperConcreteWash.position.set(6.8 * floorScale, 11.1 * heightScale, 0.6 * floorScale);
  scene.add(upperConcreteWash);

  // 5. Rear Console, Bookshelf Alcove & Water Lilies Gallery Fill
  const rearGalleryLight = new THREE.PointLight(0xffc082, 34, 17, 1.9);
  rearGalleryLight.position.set(-2.4 * floorScale, 3.2 * heightScale, 4.6 * floorScale);
  scene.add(rearGalleryLight);

  // Merge static batches cleanly and enable shadow casting/receiving
  for (const [material, parts] of batches) {
    const combined = mergeGeometries(parts);
    if (!combined) throw new Error('Wave Zone interior geometry merge failed');
    parts.forEach(g => g.dispose());
    const mesh = new THREE.Mesh(combined, material);
    mesh.name = 'Wave Zone interior';
    if (shadowCasters.has(material)) mesh.castShadow = true;
    if (shadowReceivers.has(material)) mesh.receiveShadow = true;
    if (material === glass) mesh.renderOrder = 3;
    scene.add(mesh);
  }

  // ================= SCANNED CC0 HERO PROPS =================
  const controller = new AbortController();
  const gltf = new GLTFLoader();
  function prop(file: string, place: (object: THREE.Group) => void) {
    void fetch('/3d/wave-zone/' + file + '.glb', { signal: controller.signal })
      .then(r => {
        if (!r.ok) throw new Error(file + ' unavailable');
        return r.arrayBuffer();
      })
      .then(data => gltf.parseAsync(data, ''))
      .then(({ scene: object }) => {
        if (controller.signal.aborted) {
          object.traverse(node => {
            if (!(node instanceof THREE.Mesh)) return;
            node.geometry.dispose();
            for (const material of ([] as THREE.Material[]).concat(node.material)) {
              for (const item of Object.values(material)) if (item instanceof THREE.Texture) item.dispose();
              material.dispose();
            }
          });
          return;
        }
        object.traverse(node => {
          if (!(node instanceof THREE.Mesh)) return;
          node.castShadow = true;
          node.receiveShadow = true;
          for (const material of ([] as THREE.Material[]).concat(node.material)) {
            if (material instanceof THREE.MeshStandardMaterial) {
              material.envMapIntensity = Math.max(material.envMapIntensity, 0.95);
            }
          }
        });
        place(object);
        scene.add(object);
        onShadowDirty?.();
      }).catch(error => { if (!controller.signal.aborted) console.warn('Wave Zone asset', error); });
  }

  prop('lounge-chair', chair => {
    chair.position.copy(seatPoint(-.68, 0, .35));
    chair.rotation.y = 2.95;
  });
  prop('bronze-whale', whale => {
    const bounds = new THREE.Box3().setFromObject(whale);
    const center = bounds.getCenter(new THREE.Vector3());
    const scale = 1.05 / bounds.getSize(new THREE.Vector3()).length();
    whale.scale.setScalar(scale);
    whale.position.set(
      9.06 * floorScale - center.x * scale,
      .928 * heightScale - bounds.min.y * scale,
      -5.22 * floorScale - center.z * scale,
    );
  });

  return {
    update(elapsed: number) {
      // Gentle organic candle flame shimmer + ultra-subtle chandelier luxury warmth breathing
      const flicker = 0.92 + 0.08 * Math.sin(elapsed * 9.3) + 0.05 * Math.sin(elapsed * 17.7 + 1.2);
      candleLight.intensity = 2.6 * flicker;
      candleFlame.scale.set(0.95 + 0.07 * Math.sin(elapsed * 12.1), 0.92 + 0.14 * flicker, 0.95 + 0.07 * Math.cos(elapsed * 11.4));
      frostedDiffuser.emissiveIntensity = 1.48 + 0.08 * Math.sin(elapsed * 0.85);
      beamMat.uniforms.uOpacity.value = 0.064 + 0.008 * Math.sin(elapsed * 0.65);
    },
    dispose() {
      controller.abort();
      brushedRough.dispose();
      stonewareDiff.dispose();
      plushRugMaps.diff.dispose();
      plushRugMaps.rough.dispose();
      pageTex.dispose();
      beamMat.dispose();
    },
  };
}
