import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { cdn } from '../../staticCdn';
import { fetchGitAsset } from '../../gitAssets';
import { GitTextureLoader } from './GitTextureLoader';
import { floorScale, heightScale } from './roomDimensions';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildLuxuryLoungeSuite } from './luxurySuite';
import { frontGlazing, INTERIOR_LAYER } from './glazing';

import { plantLounge, planterBounds } from './loungePlanting';
import { buildGalleryArcade, buildWindowDrapes } from './galleryArchitecture';
import { buildSalon, salonBounds } from './salon';
import { buildDiningRoom, diningBounds } from './diningRoom';
import { buildObservatory, observatorySeats, stairLighting } from './observatory';

// Finish textures come from the CDN (WAVE_STATIC_PIN), like the rest of Wave Zone.
const leafUrl = cdn('/3d/wave-zone/finishes/strelitzia-leaf.webp');
const stoneUrl = cdn('/3d/wave-zone/finishes/vein-cut-travertine.webp');
const quartzUrl = cdn('/3d/wave-zone/finishes/tidal-quartzite.webp');
const rugUrl = cdn('/3d/wave-zone/finishes/contour-wool.webp');
const artUrl = cdn('/3d/wave-zone/finishes/basalt-tide.webp');

type Bounds = [number, number, number, number];

// Position the seating ensemble deep enough in the lounge (~8.8m from the front glass)
// so a seated viewer takes in the entire LED market map, ocean horizon, and upper window
// all the way to the coffered ceiling in one unobstructed panoramic vista.
const seating = new THREE.Matrix4().makeTranslation(-4, 0, -4.4);
const seatPoint = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyMatrix4(seating);
export const seatedEye = seatPoint(4, 1.62, 1.68);

const seatBounds: Bounds[] = [
  [1.38, 6.74, 1.25, 2.96], [5.37, 6.74, -1.24, 1.25],
  [2.15, 4.76, -.82, .27], [-1.38, .02, -.38, 1.11],
  [6.95, 7.81, 1.02, 1.88], [2.02, 6.0, 2.99, 3.37],
];
export const furnitureBounds: Bounds[] = [
  ...[-5.68, 5.68].map(z => [-10.43,-9.56,z-.37,z+.37].map(n=>n*floorScale) as Bounds),
  ...diningBounds,
  ...salonBounds,
  ...observatorySeats.map(b => b.map(n => n * floorScale) as Bounds),
  ...planterBounds,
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
  panel(new THREE.Color(.7, 2.8, 2.5), 22, .45, [0, 11.8, -11.8], [-Math.PI / 4, 0, 0]);
  panel(new THREE.Color(.91, .62, 1.54), 8, .8, [-7, 6, -12.7], [0, 0, -.12]);
  panel(coveWarm, 16, 0.45, [11.8, 11.8, 0], [0, -Math.PI / 2, Math.PI / 4]);
  panel(new THREE.Color(3.6, 2.1, 1.0), 20, 0.28, [0, 4.8, 12.2], [0, Math.PI, 0]);
  panel(new THREE.Color(3.8, 2.2, 1.05), 15, 0.28, [12.2, 4.8, 0], [0, -Math.PI / 2, 0]);

  // Local warm reading lamp & soffit pool specular accents
  panel(new THREE.Color(6.5, 3.8, 1.7), 1.4, 1.4, [6.2, 2.4, 2.8], [0, -Math.PI / 2, 0]);
  panel(new THREE.Color(4.2, 2.5, 1.2), 2.8, 1.0, [-6.5, 3.2, 11.5], [0, Math.PI, 0]);
  panel(new THREE.Color(0.05, 0.06, 0.08), 28, 28, [0, -0.5, 0], [-Math.PI / 2, 0, 0]); // dark stone floor

  const pmrem = new THREE.PMREMGenerator(renderer);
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

export function buildInterior(scene: THREE.Scene, renderer: THREE.WebGLRenderer, viewer: THREE.PerspectiveCamera, onShadowDirty?: () => void, manager?: THREE.LoadingManager) {
  if (!scene.environment) scene.environment = buildArchitecturalEnvironment(renderer);

  // Shared finishes should not force an entire second room through the GPU
  // when its geometry is behind the viewer.
  const lounge = new Map<Material, THREE.BufferGeometry[]>();
  const west = new Map<Material, THREE.BufferGeometry[]>();
  let batches = lounge;
  const shadowCasters = new Set<Material>();
  const shadowReceivers = new Set<Material>();
  const textureLoader = new GitTextureLoader(manager).setCrossOrigin('anonymous');

  const texture = (file: string, color: boolean) => {
    const t = textureLoader.load(cdn(assetRoot + file + '.webp'));
    if (color) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    return t;
  };
  const mat = (color: THREE.ColorRepresentation, roughness = .5, metalness = 0) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness });

  const brushedRough = brushedMetalMaps();
  const stonewareDiff = ceramicStonewareMap();
  const pile = textureLoader.load(rugUrl);
  pile.colorSpace = THREE.SRGBColorSpace;
  pile.anisotropy = 8;
  const travertine = textureLoader.load(stoneUrl);
  travertine.colorSpace = THREE.SRGBColorSpace;
  travertine.wrapS = travertine.wrapT = THREE.MirroredRepeatWrapping;
  travertine.anisotropy = 8;
  const honedStone = new THREE.MeshStandardMaterial({
    map: travertine, bumpMap: travertine, bumpScale: .008, roughness: .68, envMapIntensity: .62,
  });
  const pageTex = bookPagesTexture();

  // ================= FULL PBR ARCHITECTURAL & FURNITURE MATERIALS =================
  const walnutArm = texture('smoked_walnut_veneer_arm', false);
  const veneer = new THREE.MeshPhysicalMaterial({
    color: '#bc9b7e',
    map: texture('smoked_walnut_veneer_diff', true),
    normalMap: texture('smoked_walnut_veneer_nor', false),
    normalScale: new THREE.Vector2(.49, .49),
    roughnessMap: walnutArm,
    aoMap: walnutArm,
    aoMapIntensity: .68,
    roughness: .66,
    clearcoat: .24,
    clearcoatRoughness: .34,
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
  const velvetPileNor = texture('velour_velvet_nor', false);
  const velvetSlate = new THREE.MeshPhysicalMaterial({
    color: '#4c5968',
    map: texture('velour_velvet_diff', true),
    normalMap: velvetPileNor,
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

  // Woven wool and silk catch light differently along the contour-patterned pile.
  const rug = new THREE.MeshPhysicalMaterial({
    color: '#c8ccd4',
    map: pile,
    normalMap: velvetPileNor,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: velvetArm,
    roughness: .92,
    metalness: .02,
    sheen: 1.0,
    sheenColor: new THREE.Color('#778b91'),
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

  // Vein color and surface relief share the same mineral field.
  const finishAsset = (name: string, srgb = false) => {
    const map = textureLoader.load(cdn('/3d/wave-zone/finishes/' + name + '.webp'));
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = 8;
    if (srgb) map.colorSpace = THREE.SRGBColorSpace;
    return map;
  };
  const stoneColor = finishAsset('nocturne', true);
  const stoneRoughness = finishAsset('nocturne-grain');
  const floor = new THREE.MeshPhysicalMaterial({
    map: stoneColor,
    roughnessMap: stoneRoughness,
    bumpMap: stoneRoughness,
    bumpScale: .0018,
    color: '#969192',
    roughness: .98,
    specularIntensity: .42,
    clearcoat: .08,
    clearcoatRoughness: .36,
    envMapIntensity: .38,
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
    bumpMap: stoneRoughness,
    bumpScale: .0025,
    roughness: .52,
    metalness: .02,
    clearcoat: .23,
    clearcoatRoughness: .32,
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
    const geo = radius ? new RoundedBoxGeometry(...size, radius < .025 ? 1 : 3, radius) : new THREE.BoxGeometry(...size);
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

  // Flush brass and vein-cut stone inlay frame the polished field of floor slabs.
  for (const x of [-9.22, 9.22]) {
    box(honedStone, [x, .0035, 0], [.13, .004, 10.82], 0, [0, 0, 0], [.18, 5]);
    box(bronze, [x - Math.sign(x) * .081, .0035, 0], [.012, .004, 10.69]);
  }
  for (const z of [-5.35, 5.35]) {
    box(honedStone, [0, .0035, z], [18.31, .004, .12], 0, [0, 0, 0], [7, .18]);
    box(bronze, [0, .0035, z - Math.sign(z) * .077], [18.27, .004, .012]);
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
  for (const y of [.034, crossbar, top - .035]) {
    box(dark, [0, y, -6.04], [20.12, .068, .15], .005);
    box(darkBronze, [0, y, -5.96], [20.08, .022, .020], .003);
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
  const hasReflection = renderer.extensions.has("EXT_color_buffer_float");
  if (!hasReflection) add(glass, new THREE.PlaneGeometry(19.94, top - .08), [0, top / 2, -6.009]);
  // The former west window is now an open structural arch between the halls.
  const portal = new THREE.Shape();
  portal.moveTo(-6,0); portal.lineTo(-5.32,0);
  portal.bezierCurveTo(-5.32,4.52,-3.82,7.46,0,7.46);
  portal.bezierCurveTo(3.82,7.46,5.32,4.52,5.32,0);
  portal.lineTo(6,0); portal.lineTo(6,top); portal.lineTo(-6,top); portal.closePath();
  const portalGeo = new THREE.ExtrudeGeometry(portal, {
    depth:.65, bevelThickness:.045, bevelSize:.045, bevelSegments:3, curveSegments:40,
  });
  add(honedStone,portalGeo,[-10.36,0,0],[0,Math.PI/2,0],[.26,.26]);

  // The lounge rises above the lower observatory. Finish the exposed west
  // elevation seen through its oculus with standing-seam bronze cladding.
  for (let i = 0; i < 16; i++) {
    const z = -6 + (i + .5) * .75;
    const sill = 7.98 - .089 * z * z;
    box(darkBronze, [-10.425,(sill + top)/2,z], [.055,top-sill,.746], 0, [0,0,0], [.6,1.8]);
    box(bronze, [-10.465,(sill + top)/2,z-.36], [.028,top-sill,.018]);
  }
  box(darkBronze, [-10.44,top+.005,0], [.14,.08,12.04]);

  const drapery = cloth.clone();
  drapery.color.set('#e6dece');
  drapery.side = THREE.DoubleSide;
  shadowReceivers.add(drapery);
  shadowCasters.add(drapery);
  shadowReceivers.add(honedStone);
  const leafMap = textureLoader.load(leafUrl);
  leafMap.colorSpace = THREE.SRGBColorSpace;
  const blade = new THREE.MeshStandardMaterial({
    map: leafMap, alphaTest: .42, side: THREE.DoubleSide, roughness: .57, envMapIntensity: .52,
  });
  const stem = mat('#5f6c43', .72);
  shadowCasters.add(blade);
  shadowReceivers.add(blade);
  plantLounge({ add, cylinder, groundShadow }, blade, stem, honedStone, darkCeramic);
  buildWindowDrapes({ add, box }, drapery, darkBronze);
  buildGalleryArcade({ add, box }, honedStone, veneer);

  // Shadow-gap backing behind individually bookmatched vertical smoked-walnut wall panels
  box(black, [10.09, top / 2, 0], [.18, top + .04, 12.18]);
  box(black, [0, top / 2, 6.09], [20.18, top + .04, .18]);

  function timberPanel(position: Vec, size: Vec, index: number, longWall: boolean) {
    const geometry = new RoundedBoxGeometry(...size, 2, .005);
    const uv = geometry.getAttribute('uv'), vertices = geometry.getAttribute('position');
    const flip = index % 2 === 0 ? 1 : -1;
    const pair = Math.floor(index / 2);
    for (let i = 0; i < uv.count; i++) {
      const horizontal = longWall ? vertices.getZ(i) : vertices.getX(i);
      const vertical = vertices.getY(i);
      // True vertical architectural walnut veneer grain with bookmatched mirror rhythm
      uv.setXY(
        i,
        .24 + vertical * .26 + .16 * Math.sin(pair * 1.47),
        .50 + flip * horizontal * .38 + .31 * Math.sin(pair * 2.31),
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
    box(honedStone, [9.97, 4.36, -4.8 + i * 2.4], [.11, 2.12, 2.384], .006, [0, (i % 2) * Math.PI, 0], [.55 + .07 * i, .72 + .08 * i]);
  }
  for (let i = 0; i < 7; i++) {
    box(honedStone, [-8.57 + i * 2.856, 4.36, 5.94], [2.838, 2.12, .11], .006, [0, (i % 2) * Math.PI, 0], [.83 + i * .04, .73 + i * .05]);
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
  box(honedStone, [7.33, 3.89, .95], [.072, .45, 9.69], .012, [0, 0, 0], [1.2, 2.4]);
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

  // Oak-toned acoustic blades sit inside each ceiling coffer.
  for (let bay = 0; bay < 5; bay++) {
    for (let rib = 0; rib < 12; rib++) {
      const x = -7.1 + bay * 3.55 + (rib - 5.5) * .27;
      const drop = .07 * (1 + Math.cos((rib - 5.5) * .52 + bay * .84));
      // Rotate the cut so the long grain runs along each ceiling blade.
      box(veneer, [x, top - .13 - drop/2, 0], [9.36, .14 + drop, .085], 0, [0, Math.PI/2, 0], [2.8, .12]);
      if (rib === 2 || rib === 9) {
        box(bronze, [x, top - .212 - drop, 0], [.089,.026,9.36]);
        box(amber, [x, top - .227 - drop, 0], [.016,.008,9.04]);
      }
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

  // Bind the edges of the lounge rug with a narrow darker welt.
  box(rug, [3.51, .024, .75], [7.84, .042, 4.78], .014, [0, 0, 0], [1, 1]);
  for (const x of [-.38, 7.40]) box(boundEdge, [x, .034, .75], [.056, .018, 4.78], .006, [0, 0, 0], [1, 5.2]);
  for (const z of [-1.62, 3.12]) box(boundEdge, [3.51, .034, z], [7.84, .018, .056], .006, [0, 0, 0], [7.5, 1]);

  // Inset the binding into the pile with a double stitched border.
  for (const inset of [.082,.122]) {
    for (const side of [-1,1]) {
      box(thread,[3.51+side*(3.92-inset),.046,.75],[.012,.003,4.78-2*inset]);
      box(thread,[3.51,.046,.75+side*(2.39-inset)],[7.84-2*inset,.003,.012]);
    }
  }
  const rugY = .045;
  groundShadow(-.68, .35, 1.18, 1.18, .006); // tighter, subtle chair contact shadow

  const luxurySuite = buildLuxuryLoungeSuite({
    scene,
    seatPoint,
    add,
    box,
    cylinder,
    path,
    groundShadow,
    registerShadow: (m, cast, receive) => {
      if (cast) shadowCasters.add(m);
      if (receive) shadowReceivers.add(m);
    },
    rugY,
    materials: {
      veneer,
      darkBronze,
      bronze,
      amber,
      wash,
      velvetSlate,
      velvetEspresso,
      cloth,
      throwFabric,
      stoneware,
      darkCeramic,
      paperPages,
      bookCoverA,
      bookCoverB,
      brushedRough,
      leatherNor: leather.normalMap!,
      leatherArm,
      velvetNor: velvetPileNor,
      velvetArm,
      travertine,
      boucle: finishAsset('oat-boucle', true),
      pile: finishAsset('boucle-pile'),
      jacquard: finishAsset('tidal-jacquard', true),
      slabColor: stoneColor,
      slabRoughness: stoneRoughness,
    },
  });
  const { candleFlame, candleLight } = luxurySuite;

  // Bronze-framed console along the back of the sectional, seen from the entrance.
  box(veneer, [4.01, .65, 3.18], [3.98, .082, .38], .034, [0, 0, 0], [2.8, .46]);
  for (const x of [2.27, 5.75]) {
    box(darkBronze, [x, .34, 3.18], [.065, .60, .31], .014);
    box(bronze, [x, .045, 3.18], [.23, .036, .34], .012);
  }
  // Hardback jackets overhang the paper block. The spine, endpaper and
  // turned-in edges catch separate highlights from the reading lights.
  function volume(cover: Material, x: number, y: number, z: number, width: number, height: number, yaw: number) {
    const rot: Vec = [0,yaw,0];
    const board = .005;
    for (const h of [y+board*.5, y+height-board*.5]) {
      box(cover,[x,h,z],[width,board,.318],.002,rot);
    }
    const spine = width*.5-.006;
    box(cover,[x-spine*Math.cos(yaw),y+height*.5,z+spine*Math.sin(yaw)],[.012,height,.318],.005,rot);
    box(paperPages,[x,y+height*.5,z],[width-.022,height-board*2,.302],.003,rot);
  }
  volume(bookCoverB,3.09,.691,3.19,.59,.057,-.07);
  volume(bookCoverA,3.08,.748,3.17,.52,.051,.05);
  const bowlProfile = [[.065, 0], [.13, .015], [.20, .085], [.22, .125], [.212, .13], [.17, .088], [.07, .045], [0, .045]];
  add(stoneware, new THREE.LatheGeometry(bowlProfile.map(([r, y]) => new THREE.Vector2(r, y)), 40), [5.12, .692, 3.16]);

  // Fluted bronze & marble side table with iconic glowing frosted-glass orb lamp (concept art signature!)
  const orbGlass = new THREE.MeshPhysicalMaterial({
    color: '#b69c80',
    emissive: new THREE.Color(1.0, .66, .32),
    emissiveIntensity: 1.55,
    roughness: .28,
    metalness: 0,
    clearcoat: .85,
    clearcoatRoughness: .12,
    envMapIntensity: 1.1,
  });
  // The bronze base shades the lower diffuser. At grazing angles the
  // longer path through opal glass attenuates the warm inner source.
  orbGlass.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `
      #include <emissivemap_fragment>
      float facing=clamp(dot(normal,normalize(vViewPosition)),0.,1.);
      float up=inverseTransformDirection(normal,viewMatrix).y;
      float socket=smoothstep(-.95,-.32,up);
      totalEmissiveRadiance *= (.17+1.22*facing)*(.32+.68*socket);
    `);
  };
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

  // Recessed shelf framed by a pair of ribbed walnut cabinets.
  box(veneer, [4.01,.161,3.18], [3.65,.051,.34], .011);
  box(amber, [4.01,.599,3.292], [3.59,.013,.022]);
  for (const x of [2.65,5.37]) {
    box(darkBronze,[x,.39,3.18],[.847,.438,.312]);
    for (let j=-7;j<=7;j++) box(veneer,[x+j*.056,.39,3.344],[.035,.424,.032]);
    box(bronze,[x,.172,3.358],[.845,.019,.014]);
    lamp(x + Math.sign(x-4)*.23,.691,3.17,.82);
  }
  for (let i=0;i<3;i++) volume(i%2 ? bookCoverA : bookCoverB,3.57,.1865+i*.067,3.19,.594,.067,.06-i*.055);
  buildingSeating = false;

  // Suspended waveguide. The bronze spine and opal inserts follow parallel
  // closed contours, with cable drops attached to the actual ceiling plane.
  const opalEdge = new THREE.MeshPhysicalMaterial({
    color: '#b1dfdb', roughness: .32, metalness: .18,
    emissive: new THREE.Color(.32, 1.45, 1.28), clearcoat: .55,
  });
  for (let band = 0; band < 3; band++) {
    const contour = Array.from({ length: 80 }, (_, i) => {
      const a = i * Math.PI / 40;
      return new THREE.Vector3(
        -2.1 + (3.85 - band * .31) * Math.cos(a),
        5.46 + .48 * Math.sin(a * 2 + .35) + .39 * Math.cos(a) + band * .17,
        -1.65 + (1.19 - band * .13) * Math.sin(a) - .32 * Math.cos(a * 2),
      );
    });
    // Vertical facets and bronze ferrules ride the crest of the outer contour.
    // All inserts share existing batches, even when seen in the floor mirror.
    if (band === 0) contour.forEach((p, i) => {
      const phase = i * Math.PI / 40;
      const height = .16 + .54 * (.5 + .5*Math.cos(phase*3 - .7))
        + .22 * (.5 + .5*Math.sin(phase*5));
      cylinder(bronze, [p.x, p.y + height*.5, p.z], .013, .013, height, 6);
      cylinder(i % 4 === 0 ? opalEdge : frostedDiffuser,
        [p.x, p.y + height*.84, p.z], .017, .027, height*.62, 6);
      cylinder(bronze, [p.x, p.y + height*1.15, p.z], .022, .022, .034, 6);
    });
    path(bronze, contour, .048, true);
    path(opalEdge, contour.map(p => p.clone().add(new THREE.Vector3(0, -.04, 0))), .021, true);
    for (const i of [0, 27, 54]) {
      const p = contour[i];
      cylinder(darkBronze, [p.x, (top + p.y) / 2, p.z], .006, .006, top - p.y, 6);
    }
  }

  const quartz = textureLoader.load(quartzUrl);
  quartz.colorSpace = THREE.SRGBColorSpace;
  quartz.wrapS = quartz.wrapT = THREE.MirroredRepeatWrapping;
  quartz.anisotropy = Math.min(12, renderer.capabilities.getMaxAnisotropy());
  const quartzite = new THREE.MeshPhysicalMaterial({
    map: quartz, roughness: .36, clearcoat: .35, clearcoatRoughness: .2,
    bumpMap: quartz, bumpScale: .0015,
  });
  const observatoryGlass = glass.clone();
  observatoryGlass.side = THREE.DoubleSide;
  const artMap = textureLoader.load(artUrl);
  artMap.colorSpace = THREE.SRGBColorSpace;
  artMap.anisotropy = Math.min(12, renderer.capabilities.getMaxAnisotropy());
  const lightbox = new THREE.MeshBasicMaterial({ map: artMap, color: 0xebdfd5 });
  const limestone = honedStone.clone(), courtMarble = floor.clone();
  limestone.color.set("#c2b6a2");
  stairLighting(limestone);
  stairLighting(courtMarble);
  shadowReceivers.add(courtMarble);
  shadowReceivers.add(limestone);
  batches = west;
  buildObservatory({add, box, cylinder}, {
    stone:limestone, marble:courtMarble, bronze:bronze, wood:veneer,
    glass:observatoryGlass, light:opalEdge, quartz:quartzite,
    linen:velvetSlate, art:lightbox, amber,
  });
  batches = lounge;
  const oculusLight = new THREE.PointLight(0x83d9ff, 112, 26, 1.85);
  oculusLight.position.set(-21.2 * floorScale, 6.8 * heightScale, -.8);
  scene.add(oculusLight);
  const galleryBounce = new THREE.PointLight(0xffac6a, 41, 18, 2);
  galleryBounce.position.set(-23 * floorScale, 3.7 * heightScale, 4.8 * floorScale);
  scene.add(galleryBounce);
  const seaVelvet = velvetSlate.clone();
  seaVelvet.color.set('#32615b');
  const silk = frostedDiffuser.clone();
  silk.emissive.set('#ffb872');
  silk.map = travertine;
  silk.emissiveMap = travertine;
  silk.emissiveIntensity = .85;
  for (const finish of [quartzite, seaVelvet]) {
    shadowCasters.add(finish);
    shadowReceivers.add(finish);
  }
  buildDiningRoom({ add, box, cylinder, groundShadow }, {
    walnut: veneer, bronze: darkBronze, stone: quartzite, upholstery: seaVelvet, linen: cloth,
    opal: silk, ceramic: stoneware, foliage: seaVelvet, rug, binding: boundEdge, amber,
  });

  // ================= CREDENZA, WALL RELIEF & GALLERY ART =================
  box(veneer, [9.43, .49, 2.2], [.89, .76, 4.72], .024, [0, 0, 0], [1.4, 3.6]);
  box(darkBronze, [9.41, .07, 2.2], [.82, .12, 4.58], .01);
  // Floating warm toe-kick accent LED strip beneath the walnut credenza & rear console
  box(amber, [8.995, .075, 2.2], [.014, .010, 4.42]);
  add(wash, new THREE.PlaneGeometry(4.65, .72), [8.64, .009, 2.2], [-Math.PI / 2, 0, -Math.PI / 2]);
  box(honedStone, [9.39, .919, 2.2], [1.01, .095, 4.79], .020, [0, 0, 0], [1.1, 3.2]);
  for (let i = 0; i < 4; i++) box(bronze, [8.973, .64, .54 + i * 1.12], [.026, .022, .31], .005);

  buildSalon({ add, box, cylinder, groundShadow }, {
    wood: veneer, bronze, dark: darkBronze, velvet: seaVelvet, linen: cloth, stone: quartzite,
    rug, opal: silk, amber, ice: opalEdge, marble, ceramic: stoneware, book: bookCoverA, pages: paperPages,
  });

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
    art.map = textureLoader.load(cdn('/3d/exchange-floor/art/' + file + '-1k.webp'));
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
  luxurySuite.cushion(cloth, [9.34, .585, -3.32], [.74, .185, 2.44], 0, 0, { piping: false, seed: 21 });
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
  const chandelierSpot = new THREE.SpotLight(0xffc088, 48, 24, 0.94, 0.78, 1.55);
  chandelierSpot.position.set(pendantOriginX * floorScale, 8.2 * heightScale, pendantOriginZ * floorScale);
  chandelierSpot.target.position.copy(seatPoint(3.9, 0.45, 0.65));
  // Cache the main pendant's shadow with the moon and reading lamp. Narrow
  // the shadow frustum to the seating group to resolve the feet on the rug.
  chandelierSpot.castShadow = true;
  chandelierSpot.shadow.mapSize.set(1536,1536);
  chandelierSpot.shadow.camera.near = 2;
  chandelierSpot.shadow.camera.far = 17;
  chandelierSpot.shadow.focus = .79;
  chandelierSpot.shadow.bias = -.00028;
  chandelierSpot.shadow.normalBias = .009;
  chandelierSpot.shadow.radius = 3;
  scene.add(chandelierSpot, chandelierSpot.target);

  // The bronze shades throw short, downward pools onto the console.
  // Keep their reach below the LED and the window glass.
  for (const x of [2.42,5.60]) {
    const pool = new THREE.SpotLight(0xffce90,.49,1.35,1.32,.87,2);
    pool.position.copy(seatPoint(x,.97,3.17));
    pool.target.position.copy(seatPoint(x,.69,3.17));
    scene.add(pool,pool.target);
  }

  // 2. Right Gallery Museum Track Spot: grazes Starry Night, bronze wave relief, credenza & bronze whale
  const gallerySpot = new THREE.SpotLight(0xffcf98, 92, 24, 0.82, 0.74, 1.55);
  gallerySpot.position.set(5.8 * floorScale, 11.4 * heightScale, -1.6 * floorScale);
  gallerySpot.target.position.set(9.8 * floorScale, 2.1 * heightScale, -2.1 * floorScale);
  scene.add(gallerySpot, gallerySpot.target);

  // 3. Intimate Frosted Glass Orb Reading Lamp (static-cached 1024px soft shadow)
  const readingLampPos = seatPoint(7.38, 0.94, 1.45);
  const readingLight = new THREE.PointLight(0xffaa59, 7, 11, 2);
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
  const rearGalleryLight = new THREE.PointLight(0xffd7ad, 14, 18, 1.9);
  rearGalleryLight.position.set(-4.1 * floorScale, 2.04 * heightScale, 2.05 * floorScale);
  scene.add(rearGalleryLight);

  // Merge static batches cleanly and enable shadow casting/receiving
  for (const [material, parts] of [...lounge, ...west]) {
    const combined = mergeGeometries(parts);
    if (!combined) throw new Error('Wave Zone interior geometry merge failed');
    parts.forEach(g => g.dispose());
    const mesh = new THREE.Mesh(combined, material);
    mesh.name = 'Wave Zone interior';
    if (shadowCasters.has(material)) mesh.castShadow = true;
    if (shadowReceivers.has(material)) mesh.receiveShadow = true;
    if (material === glass) mesh.renderOrder = 3;
    if (!material.transparent) mesh.layers.enable(INTERIOR_LAYER);
    scene.add(mesh);
  }
  const glazing = hasReflection ? frontGlazing(scene,viewer,top) : null;

  // ================= SCANNED CC0 HERO PROPS =================
  const controller = new AbortController();
  const gltf = new GLTFLoader();
  function prop(file: string, place: (object: THREE.Group) => void) {
    const assetKey = '/3d/wave-zone/' + file + '.glb';
    manager?.itemStart(assetKey);
    void fetchGitAsset(cdn(assetKey), { signal: controller.signal })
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
          node.layers.enable(INTERIOR_LAYER);
          for (const material of ([] as THREE.Material[]).concat(node.material)) {
            if (material instanceof THREE.MeshStandardMaterial) {
              material.envMapIntensity = Math.max(material.envMapIntensity, 0.95);
            }
          }
        });
        place(object);
        scene.add(object);
        onShadowDirty?.();
      }).catch(error => { if (!controller.signal.aborted) console.warn('Wave Zone asset', error); })
      .finally(() => { manager?.itemEnd(assetKey); });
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
    floorRoughness: stoneRoughness,
    update(elapsed: number, scenic: boolean) {
      if (glazing) glazing.pane.visible = !scenic;
      // Gentle organic candle flame shimmer + ultra-subtle chandelier luxury warmth breathing
      const flicker = 0.92 + 0.08 * Math.sin(elapsed * 9.3) + 0.05 * Math.sin(elapsed * 17.7 + 1.2);
      candleLight.intensity = .095 * flicker;
      candleFlame.rotation.z = .11 * Math.sin(elapsed*5.2) + .047 * Math.sin(elapsed*11.4);
      candleFlame.scale.set(0.95 + 0.07 * Math.sin(elapsed * 12.1), 0.92 + 0.14 * flicker, 0.95 + 0.07 * Math.cos(elapsed * 11.4));
      frostedDiffuser.emissiveIntensity = 1.48 + 0.08 * Math.sin(elapsed * 0.85);
      beamMat.uniforms.uOpacity.value = 0.064 + 0.008 * Math.sin(elapsed * 0.65);
    },
    dispose() {
      controller.abort();
      glazing?.dispose();
      if (hasReflection) glass.dispose();
      chandelierSpot.shadow.dispose();
      readingLight.shadow.dispose();
      brushedRough.dispose();
      stonewareDiff.dispose();
      pageTex.dispose();
      beamMat.dispose();
      luxurySuite.dispose();
    },
  };
}
