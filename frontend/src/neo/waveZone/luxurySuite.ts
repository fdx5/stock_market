/**
 * Real-World Italian Quiet-Luxury Flagship Lounge Suite (Poliform Saint-Germain / Minotti White aesthetic)
 *  - L-shaped ('ㄱ') Low-Profile Sculpted Italian Bouclé / Cashmere-Linen Sofa:
 *      * Warm Stone-Ivory / Cashmere-Greige woven Italian bouclé-linen upholstery (creates effortless
 *        architectural contrast against the dark walnut walls, dark-grey plush rug, and dark marble table!)
 *      * Subdivided cloth panels with a soft crown and metric weave UVs
 *      * ZERO artificial gimmicks (no gaudy gold stripes, no floating cylindrical headrest tubes, no glued trays)
 *      * Clean monolithic low-profile upholstered wrap-around frame resting on a subtle recessed dark-bronze
 *        floating shadow plinth
 *      * Generous wide 3-module lounge seating + deep 'ㄱ' chaise, soft asymmetric back cushions,
 *        4 understated designer throw pillows (charcoal-taupe cashmere, smoked espresso velvet, sand linen),
 *        and a casually draped dark charcoal-oatmeal throw blanket.
 *  - Harmonious Quiet-Luxury Dual-Level Coffee Table:
 *      * Tier 1: Soft-stadium honed/polished Nero-Calacatta dark veined Italian marble monolith over
 *        refined matte smoked-bronze collar & fluted walnut oval drum + angled Roman travertine slab
 *      * Tier 2: Overlapping elevated smoked-bronze architectural glass nesting table toward the chaise
 *      * Understated curated styling: architectural art books, satin dark-bronze centerpiece bowl,
 *        warm alabaster scented candle (animated flame), cut-crystal whisky decanter & rocks glass.
 *
 * The suite shares the room?s stone finishes and batches static geometry by material.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { fabricPanel, welt } from './upholstery';

export type Vec3Tuple = [number, number, number];

export interface LuxurySuiteContext {
  scene: THREE.Scene;
  seatPoint: (x: number, y: number, z: number) => THREE.Vector3;
  add: (
    material: THREE.Material,
    g: THREE.BufferGeometry,
    pos: Vec3Tuple,
    rotation?: Vec3Tuple,
    uv?: [number, number],
  ) => void;
  box: (
    m: THREE.Material,
    p: Vec3Tuple,
    size: Vec3Tuple,
    radius?: number,
    rot?: Vec3Tuple,
    uv?: [number, number],
  ) => void;
  cylinder: (
    m: THREE.Material,
    p: Vec3Tuple,
    top: number,
    base: number,
    h: number,
    sides?: number,
    rot?: Vec3Tuple,
  ) => void;
  path: (
    m: THREE.Material,
    points: THREE.Vector3[],
    radius: number,
    closed?: boolean,
    radialSegs?: number,
  ) => void;
  groundShadow: (x: number, z: number, w: number, d: number, height?: number) => void;
  registerShadow: (m: THREE.Material, cast: boolean, receive: boolean) => void;
  rugY: number;
  materials: {
    veneer: THREE.Material;
    darkBronze: THREE.Material;
    bronze: THREE.Material;
    amber: THREE.Material;
    wash: THREE.Material;
    velvetSlate: THREE.Material;
    velvetEspresso: THREE.Material;
    cloth: THREE.Material;
    throwFabric: THREE.Material;
    stoneware: THREE.Material;
    darkCeramic: THREE.Material;
    paperPages: THREE.Material;
    bookCoverA: THREE.Material;
    bookCoverB: THREE.Material;
    brushedRough: THREE.CanvasTexture;
    leatherNor: THREE.Texture;
    leatherArm: THREE.Texture;
    velvetNor: THREE.Texture;
    velvetArm: THREE.Texture;
    travertine: THREE.Texture;
    boucle: THREE.Texture;
    pile: THREE.Texture;
    jacquard: THREE.Texture;
    slabColor: THREE.Texture;
    slabRoughness: THREE.Texture;
  };
}

export interface LuxurySuiteHandle {
  candleFlame: THREE.Mesh;
  candleLight: THREE.PointLight;
  cushion: (
    mat: THREE.Material,
    p: Vec3Tuple,
    size: Vec3Tuple,
    tilt?: number,
    yaw?: number,
    opts?: { piping?: boolean; seed?: number },
  ) => void;
  dispose: () => void;
}

// Keep an entire rounded face on the same fabric cut. Switching the projection
// per vertex stretches the weave diagonally across the curved cushion edges.
function applyUpholsteryUVs(geo: RoundedBoxGeometry, tileMeters: number) {
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  for (let i=0; i<pos.count; i++) {
    const axis = Math.floor(i * 3 / pos.count);
    const u = axis === 0 ? pos.getZ(i) : pos.getX(i);
    const v = axis === 1 ? pos.getZ(i) : pos.getY(i);
    uv.setXY(i, u/tileMeters, v/tileMeters);
  }
}

/** Soft-stadium extruded slab with chamfered bevels & planar marble UV mapping. */
function createRoundedStadiumSlab(w: number, d: number, thickness: number, cornerR: number, bevel = 0.014) {
  const hw = w * 0.5 - bevel;
  const hd = d * 0.5 - bevel;
  const r = Math.min(cornerR, hw * 0.92, hd * 0.92);
  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hd);
  shape.lineTo(hw - r, -hd);
  shape.quadraticCurveTo(hw, -hd, hw, -hd + r);
  shape.lineTo(hw, hd - r);
  shape.quadraticCurveTo(hw, hd, hw - r, hd);
  shape.lineTo(-hw + r, hd);
  shape.quadraticCurveTo(-hw, hd, -hw, hd - r);
  shape.lineTo(-hw, -hd + r);
  shape.quadraticCurveTo(-hw, -hd, -hw + r, -hd);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.004, thickness - bevel * 2),
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 5,
    curveSegments: 24,
  });
  geo.rotateX(-Math.PI / 2);
  geo.center();
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, (pos.getX(i) / w) + 0.5, (pos.getZ(i) / d) + 0.5);
  }
  uv.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a genuinely realistic, natural Italian luxury L-shaped ('ㄱ') sofa
 * paired with a harmonious dual-level Nero-Calacatta marble & smoked-glass coffee table.
 */
export function buildLuxuryLoungeSuite(ctx: LuxurySuiteContext): LuxurySuiteHandle {
  const { scene, seatPoint, add, box, cylinder, path, groundShadow, registerShadow, rugY, materials } = ctx;
  const disposableMaterials: THREE.Material[] = [];


  // 1. Flagship Warm Stone-Ivory / Cashmere-Greige Italian Bouclé-Linen Upholstery (ZERO plastic glare!)
  const stoneBoucle = new THREE.MeshPhysicalMaterial({
    color: '#ece6dc',
    map: materials.boucle,
    bumpMap: materials.pile,
    bumpScale: 0.005,
    roughness: 0.92,
    metalness: 0.0,
    clearcoat: 0.0,
    sheen: 0.88,
    sheenColor: new THREE.Color('#fff9f0'),
    sheenRoughness: 0.68,
    envMapIntensity: 0.44,
  });

  // Subtle tonal piping seam in matching slightly deeper stone-greige (never black rubber hoses!)
  const tonalPiping = new THREE.MeshStandardMaterial({
    color: '#b8afa2',
    bumpMap: materials.pile,
    bumpScale: 0.006,
    roughness: 0.90,
    metalness: 0.0,
    envMapIntensity: 0.35,
  });

  // 2. Understated Quiet-Luxury Smoked Satin Bronze (Minotti Peltro/Bronze — refined, never gaudy gold!)
  const smokedBronze = new THREE.MeshPhysicalMaterial({
    color: '#7a6856',
    roughness: 0.32,
    metalness: 0.88,
    roughnessMap: materials.brushedRough,
    bumpMap: materials.brushedRough,
    bumpScale: 0.003,
    clearcoat: 0.14,
    clearcoatRoughness: 0.30,
    envMapIntensity: 1.15,
  });

  // 3. Curated Quiet-Luxury Accent Pillow Textiles (Charcoal-Taupe Cashmere, Warm Sand Linen, Deep Espresso Velvet)
  const jacquardPillow = new THREE.MeshPhysicalMaterial({
    color: '#fff8e9',
    map: materials.jacquard,
    bumpMap: materials.pile,
    bumpScale: 0.004,
    roughness: 0.92,
    sheen: 0.90,
    sheenColor: new THREE.Color('#8e8983'),
    sheenRoughness: 0.58,
    envMapIntensity: 0.38,
  });

  const seaVelvet = new THREE.MeshPhysicalMaterial({
    color: '#426968',
    normalMap: materials.velvetNor,
    normalScale: new THREE.Vector2(0.42, 0.42),
    roughnessMap: materials.velvetArm,
    roughness: 0.88,
    sheen: 0.95,
    sheenColor: new THREE.Color('#c6b4a4'),
    sheenRoughness: 0.48,
    envMapIntensity: 0.46,
  });

  const wovenThrow = new THREE.MeshPhysicalMaterial({
    color: '#efe6cf',
    map: materials.jacquard,
    bumpMap: materials.pile,
    bumpScale: 0.004,
    roughness: 0.94,
    sheen: 0.84,
    sheenColor: new THREE.Color('#a49b90'),
    sheenRoughness: 0.65,
    envMapIntensity: 0.38,
    side: THREE.DoubleSide,
  });

  // 4. Book-Matched Nero-Calacatta Dark Veined Italian Marble
  const neroCalacattaMarble = new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    map: materials.slabColor,
    roughnessMap: materials.slabRoughness,
    bumpMap: materials.slabRoughness,
    bumpScale: 0.002,
    roughness: 0.20,
    metalness: 0.03,
    clearcoat: 0.88,
    clearcoatRoughness: 0.08,
    envMapIntensity: 1.45,
  });

  // 5. Smoked Silver-Bronze Roman Travertine
  const romanTravertine = new THREE.MeshStandardMaterial({
    color: '#bab0a2',
    map: materials.travertine,
    bumpMap: materials.travertine,
    bumpScale: 0.008,
    roughness: 0.74,
    metalness: 0.03,
    envMapIntensity: 0.56,
  });

  // 6. Smoked-Bronze Tempered Architectural Glass
  const smokedGlass = new THREE.MeshPhysicalMaterial({
    color: '#231c18',
    roughness: 0.15,
    metalness: 0.08,
    clearcoat: .4,
    clearcoatRoughness: 0.11,
    transparent: true,
    opacity: 0.50,
    envMapIntensity: 1.2,
    depthWrite: false,
  });

  // 7. Translucent Warm Alabaster Stone
  const alabaster = new THREE.MeshPhysicalMaterial({
    color: '#efe5d6',
    emissive: new THREE.Color('#9c5a20'),
    emissiveIntensity: 0.24,
    roughness: 0.38,
    metalness: 0.02,
    clearcoat: 0.30,
    clearcoatRoughness: 0.28,
    envMapIntensity: 0.70,
  });

  disposableMaterials.push(
    stoneBoucle, tonalPiping, smokedBronze, jacquardPillow, seaVelvet,
    wovenThrow, neroCalacattaMarble, romanTravertine, smokedGlass, alabaster,
  );
  for (const m of [stoneBoucle, smokedBronze, jacquardPillow, seaVelvet, wovenThrow, neroCalacattaMarble, romanTravertine, alabaster]) {
    registerShadow(m, true, true);
  }
  registerShadow(tonalPiping, false, true);

  // =========================================================================
  // 1. REAL-WORLD ITALIAN FLAGSHIP L-SHAPED ('ㄱ') STONE-IVORY BOUCLÉ SOFA
  //    (Poliform Saint-Germain / Minotti White proportions — clean, organic, ultra-natural!)
  // =========================================================================
  groundShadow(4.02, 2.08, 5.75, 2.02, rugY);
  groundShadow(6.02, 0.56, 1.62, 2.58, rugY);

  const yxzToXyz = (tilt: number, yaw: number, roll = 0): Vec3Tuple => {
    const e = new THREE.Euler().setFromQuaternion(
      new THREE.Quaternion().setFromEuler(new THREE.Euler(tilt, yaw, roll, 'YXZ')),
      'XYZ',
    );
    return [e.x, e.y, e.z];
  };

  function tailoredCushion(
    mat: THREE.Material,
    p: Vec3Tuple,
    size: Vec3Tuple,
    tilt = 0,
    yaw = 0,
    opts: { piping?: boolean; seed?: number; roundness?: number } = {},
  ) {
    const [w, h, d] = size;
    const { piping = false, seed = 0, roundness } = opts;
    const isBack = d < h;
    const r = roundness ?? Math.min(w, h, d) * (isBack ? 0.34 : 0.30);
    const hw = w * 0.5, hh = h * 0.5, hd = d * 0.5;
    const { geometry, surface } = fabricPanel(size,r,.56,v => {
      let { x, y, z } = v;
      const nx = x / hw, ny = y / hh, nz = z / hd;
      if (!isBack) {
        // Seat cushion: gentle plush down-feather loft on top, flat stable underside, soft subtle front overhang
        const topEnv = Math.max(0, 1 - nx * nx * 0.92) * Math.max(0, 1 - nz * nz * 0.92);
        if (y > 0) {
          // Subtle relaxed natural seat fullness + whisper of hand-tailored organic softness
          const microWave = 0.004 * Math.sin(nx * 5.2 + seed) * Math.cos(nz * 4.4 - seed * 0.7);
          y += (0.026 * Math.pow(topEnv, 0.75) + microWave) * (ny);
        }
        // Gentle plumpness at side cheeks
        const cheek = Math.max(0, 1 - ny * ny) * Math.max(0, 1 - nz * nz * 0.85);
        x *= 1 + 0.012 * cheek;
      } else {
        // Backrest cushion: plump ergonomic lumbar belly toward lower front, gracefully tapered top!
        const faceEnv = Math.max(0, 1 - nx * nx * 0.90) * Math.max(0, 1 - ny * ny * 0.90);
        const lumbarBelly = Math.max(0, -ny * 0.65 + 0.35);
        if (z < 0) {
          const microWave = 0.005 * Math.sin(nx * 4.6 + seed * 1.3) * Math.cos(ny * 5.0 + seed);
          z -= (0.032 * Math.pow(faceEnv, 0.72) * (0.75 + 0.45 * lumbarBelly) + microWave) * Math.abs(nz);
        }
        // Upper padding settles between stitched corners. Local tension
        // pulls the outer cloth into a few shallow diagonal gathers.
        const top = Math.max(0,ny);
        const slack = (1-nx*nx)*(.018+.008*Math.sin(4.7*nx+seed));
        const fold = Math.sin(nx*21+ny*4.1+seed) + .47*Math.sin(nx*34-ny*5.2+seed);
        const gathering = Math.exp(-18*(Math.abs(nx)-.72)**2-4*(top-.84)**2);
        y -= slack*top*top;
        z += (.013*faceEnv + .0065*fold*gathering)*Math.max(0,nz);
        const topTaper = 1 - 0.14 * Math.max(0, ny) * Math.max(0, ny);
        z *= topTaper;
      }
      v.set(x,y,z);
    });
    add(mat, geometry, p, yxzToXyz(tilt, yaw, 0), [1, 1]);

    if (piping) {
      const euler = new THREE.Euler(tilt, yaw, 0, 'YXZ');
      const origin = new THREE.Vector3(...p);
      const pts = welt(size,isBack,surface).map(v => v.applyEuler(euler).add(origin));
      path(tonalPiping, pts, .004, true, 5);
    }
  }

  // ---- A. Recessed Dark Smoked-Bronze Floating Shadow Plinth (quiet, architectural, floats 7cm off rug) ----
  // Main 3-seat wide section plinth
  box(materials.darkBronze, [4.02, 0.115, 2.13], [4.96, 0.055, 1.38], 0.012);
  for (const lx of [1.68, 3.24, 4.80, 6.36]) {
    for (const lz of [1.54, 2.72]) {
      box(smokedBronze, [lx, 0.072, lz], [0.032, 0.092, 0.068], 0.006);
    }
  }
  // Chaise section recessed plinth
  box(materials.darkBronze, [6.01, 0.115, 0.08], [1.14, 0.055, 2.42], 0.012);
  for (const lx of [5.54, 6.48]) {
    for (const lz of [-1.02, 1.12]) {
      box(smokedBronze, [lx, 0.072, lz], [0.068, 0.092, 0.032], 0.006);
    }
  }
  // Soft warm ambient recessed floor wash under the floating sofa
  box(materials.amber, [4.02, 0.105, 1.46], [4.74, 0.006, 0.012]);
  add(materials.wash, new THREE.PlaneGeometry(5.0, 0.58), [4.02, rugY + 0.004, 1.22], [-Math.PI / 2, 0, Math.PI]);

  // ---- B. Continuous Sculpted Low-Profile Upholstered Architectural Body (Poliform Saint-Germain / Minotti!) ----
  // Generous plush upholstered lower deck wrapping the entire 'ㄱ' silhouette cleanly
  const deckMain = new RoundedBoxGeometry(5.26, 0.255, 1.62, 6, 0.082);
  applyUpholsteryUVs(deckMain, 0.58);
  add(stoneBoucle, deckMain, [4.02, 0.255, 2.13], [0, 0, 0], [1, 1]);

  const deckChaise = new RoundedBoxGeometry(1.30, 0.255, 2.64, 6, 0.082);
  applyUpholsteryUVs(deckChaise, 0.58);
  add(stoneBoucle, deckChaise, [6.00, 0.255, 0.08], [0, 0, 0], [1, 1]);

  // Continuous Low Sculpted Upholstered Backrest Shell (clean unbroken organic horizon at y=0.76m!)
  const backMain = new RoundedBoxGeometry(5.26, 0.56, 0.29, 8, 0.105);
  applyUpholsteryUVs(backMain, 0.58);
  add(stoneBoucle, backMain, [4.02, 0.525, 2.81], [0.05, 0, 0], [1, 1]);

  const backChaise = new RoundedBoxGeometry(0.29, 0.56, 4.02, 8, 0.105);
  applyUpholsteryUVs(backChaise, 0.58);
  add(stoneBoucle, backChaise, [6.56, 0.525, 0.80], [0, 0, -0.05], [1, 1]);

  // Wide Sculpted Low Curved Left Armrest (classic plush Minotti architectural arm!)
  const leftArm = new RoundedBoxGeometry(0.36, 0.51, 1.62, 8, 0.115);
  applyUpholsteryUVs(leftArm, 0.58);
  add(stoneBoucle, leftArm, [1.56, 0.495, 2.13], [0, 0, 0], [1, 1]);

  // Subtle recessed dark-walnut architectural shadow trim strip ONLY at the very base of the upholstered frame
  box(materials.veneer, [4.02, 0.145, 2.13], [5.14, 0.042, 1.50], 0.012, [0, 0, 0], [4.0, 1.0]);
  box(materials.veneer, [6.00, 0.145, 0.08], [1.20, 0.042, 2.52], 0.012, [0, 0, 0], [1.2, 2.4]);

  // ---- C. Generous Wide 3-Module Deep Seat Cushions + Lush 'ㄱ' Chaise + Relaxed Back Cushions ----
  // 3 Wide Luxurious Main Lounge Seats (1.55m wide each — authentic modern flagship proportions!)
  const mainSeatXs = [2.49, 4.04, 5.59];
  mainSeatXs.forEach((x, i) => {
    const w = i === 2 ? 1.58 : 1.52;
    tailoredCushion(stoneBoucle, [x, 0.468, 1.98], [w, 0.215, 1.24], 0.012, 0, {
      piping: true, seed: i * 2.3 + 0.5,
    });
    // Soft plush detached backrest cushion with subtle natural individual slouch
    const yawVar = (i - 1) * 0.025;
    tailoredCushion(stoneBoucle, [x, 0.785, 2.52], [w - 0.04, 0.56, 0.27], 0.21 + (i % 2) * 0.02, yawVar, {
      piping: true, seed: i * 3.1 + 4.0, roundness: 0.11,
    });
  });

  // Deep Chaise Lounger Cushion (1 long sumptuous unified chaise mattress + 2 relaxed side back cushions!)
  tailoredCushion(stoneBoucle, [5.96, 0.470, 0.06], [1.26, 0.218, 2.52], 0.012, 0, {
    piping: true, seed: 11.4,
  });
  for (const [idx, z] of [[0, 0.42], [1, 1.72]] as const) {
    tailoredCushion(stoneBoucle, [6.28, 0.785, z], [1.32, 0.56, 0.27], 0.21 + idx * 0.015, Math.PI / 2 + (idx ? -0.02 : 0.02), {
      piping: true, seed: idx * 2.9 + 16.0, roundness: 0.11,
    });
  }

  // ---- D. Casually Draped Dark Charcoal-Oatmeal Cashmere Throw Blanket over the Chaise ----
  {
    const segU = 40, segV = 36;
    const clothGeo = new THREE.BufferGeometry();
    const verts: number[] = [], uvs: number[] = [], indices: number[] = [];
    for (let iv = 0; iv <= segV; iv++) {
      const v = iv / segV;
      for (let iu = 0; iu <= segU; iu++) {
        const u = iu / segU;
        const wSpan = 0.84 + 0.04 * Math.sin(v * Math.PI);
        const xLocal = (u - 0.5) * wSpan;
        const nxNorm = Math.min(1, Math.abs(xLocal) / 0.58);
        const crownFollow = 0.018 * (1 - nxNorm * nxNorm);
        let y: number, z: number;
        if (v < 0.54) {
          const t = v / 0.54;
          z = -0.32 - t * 0.90;
          y = 0.605 + crownFollow + 0.012 * Math.sin(t * Math.PI) - 0.016 * Math.pow(t, 3.2);
        } else {
          const t = (v - 0.54) / 0.46;
          const arc = Math.min(1, t * 2.1);
          const drop = Math.max(0, t - 0.24) / 0.76;
          z = -1.22 - 0.090 * Math.sin(arc * Math.PI * 0.5) - 0.010 * Math.sin(u * 13 + t * 3.5);
          y = 0.590 + crownFollow * (1 - arc * 0.7) - 0.068 * (1 - Math.cos(arc * Math.PI * 0.5)) - drop * 0.34;
        }
        const drapeFold = (0.010 * Math.sin(u * 17 + v * 4.0) + 0.005 * Math.cos(u * 29 - v * 6.5)) * (0.3 + 0.7 * v);
        const x = 5.95 + xLocal + 0.025 * Math.sin(v * 2.8) + drapeFold * 0.42;
        verts.push(x, y + Math.abs(drapeFold) * (v < 0.54 ? 0.55 : 0.2), z + drapeFold * (v >= 0.54 ? 0.85 : 0.22));
        uvs.push(u, v * 1.72);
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
    add(wovenThrow, clothGeo, [0, 0, 0]);
    // Bind the edges along the actual folds. Short twisted tassels stop above the rug.
    for (const side of [0,segU]) {
      const edge = Array.from({length:segV+1},(_,j) =>
        new THREE.Vector3().fromArray(verts,3*(j*(segU+1)+side)));
      path(tonalPiping,edge,.005,false,5);
    }
    for (let j=0;j<=segU;j++) {
      const start = new THREE.Vector3().fromArray(verts,3*(segV*(segU+1)+j));
      const length = .075+.014*Math.cos(j*3.72);
      cylinder(j%3 ? tonalPiping : seaVelvet,[start.x,start.y-length/2,start.z],.003,.007,length,5,
        [.1*Math.cos(j),0,.09*Math.sin(j)]);
    }
  }

  // ---- E. 4 Tasteful Understated Designer Throw Pillows (Natural Stylist Arrangement, ZERO polar UV!) ----
  function designerPillow(
    m: THREE.Material,
    p: Vec3Tuple,
    w: number,
    h: number,
    d: number,
    roll: number,
    yaw: number,
    tilt = 0.28,
    seed = 0,
  ) {
    const hw = w * 0.5, hh = h * 0.5, hd = d * 0.5;
    const { geometry } = fabricPanel([w,h,d],d*.46,.76,v => {
      let { x, y, z } = v;
      const nx = x / hw, ny = y / hh, nz = z / hd;
      const env = Math.max(0, 1 - nx * nx * 0.85) * Math.max(0, 1 - ny * ny * 0.85);
      // Soft pillowy fullness + subtle corner pull-out + gentle gravity slouch at bottom
      const cornerEar = Math.abs(nx * ny);
      x *= 1 + 0.06 * cornerEar;
      y *= 1 + 0.05 * cornerEar;
      z *= 0.45 + 0.85 * Math.pow(env, 0.55) + 0.08 * Math.max(0, -ny);
      z += 0.008 * Math.sin((nx - ny) * 9 + seed) * cornerEar * nz;
      v.set(x,y,z);
    });
    add(m, geometry, p, yxzToXyz(tilt, yaw, roll), [1, 1]);
  }

  designerPillow(jacquardPillow, [2.00, 0.78, 2.24], 0.54, 0.52, 0.18, -0.10, -0.26, 0.26, 0.7);
  designerPillow(seaVelvet, [2.42, 0.73, 2.12], 0.46, 0.42, 0.16, 0.08, 0.18, 0.30, 2.3);
  designerPillow(jacquardPillow, [5.86, 0.78, 2.22], 0.56, 0.52, 0.18, 0.12, 0.24, 0.25, 4.1);
  designerPillow(seaVelvet, [6.04, 0.74, 1.54], 0.50, 0.46, 0.17, -0.08, Math.PI / 2 - 0.18, 0.30, 6.2);

  // =========================================================================
  // 2. HARMONIOUS QUIET-LUXURY DUAL-LEVEL ARCHITECTURAL COFFEE TABLE
  //    (Nero-Calacatta Dark Marble + Smoked-Bronze Glass + Matte Smoked Bronze + Travertine)
  // =========================================================================
  groundShadow(3.38, -0.28, 3.05, 1.48, rugY);

  // ---- TIER 1: Primary Low Monolithic Nero-Calacatta Marble Table (x=3.14, z=-0.26, topY=0.415) ----
  // Left Pedestal: Fluted Smoked-Walnut Oval Architectural Drum with refined dark smoked-bronze rings
  {
    const px = 2.48, pz = -0.26;
    const drum = new THREE.CylinderGeometry(0.28, 0.30, 0.275, 40);
    drum.scale(1.18, 1, 0.86);
    add(materials.veneer, drum, [px, 0.19, pz]);
    const baseRing = new THREE.CylinderGeometry(0.315, 0.322, 0.022, 40);
    baseRing.scale(1.18, 1, 0.86);
    add(smokedBronze, baseRing, [px, 0.056, pz]);
    const topRing = new THREE.CylinderGeometry(0.292, 0.292, 0.018, 40);
    topRing.scale(1.18, 1, 0.86);
    add(smokedBronze, topRing, [px, 0.332, pz]);
    for (let f = 0; f < 26; f++) {
      const a = (f / 26) * Math.PI * 2;
      const fx = px + Math.cos(a) * 0.292 * 1.18;
      const fz = pz + Math.sin(a) * 0.292 * 0.86;
      cylinder(materials.veneer, [fx, 0.19, fz], 0.015, 0.016, 0.26, 8);
    }
  }

  // Right Pedestal: Sculptural Angled Roman-Travertine Monolithic Arch Slab
  {
    const rx = 3.74, rz = -0.26, yaw = -0.24;
    box(romanTravertine, [rx, 0.19, rz], [0.22, 0.275, 0.72], 0.06, [0, yaw, 0], [1.0, 1.4]);
    box(smokedBronze, [rx, 0.056, rz], [0.24, 0.020, 0.74], 0.010, [0, yaw, 0]);
    box(smokedBronze, [rx, 0.332, rz], [0.23, 0.016, 0.73], 0.008, [0, yaw, 0]);
  }

  // Recessed Matte Smoked-Bronze Shadow-Gap Collar + Soft-Stadium Nero-Calacatta Marble Slab (topY = 0.422)
  add(materials.darkBronze, createRoundedStadiumSlab(2.14, 1.00, 0.028, 0.24, 0.005), [3.14, 0.346, -0.26]);
  add(smokedBronze, createRoundedStadiumSlab(2.22, 1.06, 0.014, 0.26, 0.003), [3.14, 0.364, -0.26]);
  add(neroCalacattaMarble, createRoundedStadiumSlab(2.30, 1.12, 0.058, 0.28, 0.015), [3.14, 0.394, -0.26]);

  // ---- TIER 2: Elevated Cantilevered Smoked-Bronze Glass Nesting Table (topY = 0.506) ----
  {
    const gx = 4.36, gz = -0.34;
    const colX = 4.62, colZ = -0.34;
    cylinder(materials.veneer, [colX, 0.262, colZ], 0.162, 0.180, 0.415, 32);
    cylinder(smokedBronze, [colX, 0.056, colZ], 0.235, 0.242, 0.022, 36);
    cylinder(smokedBronze, [colX, 0.472, colZ], 0.190, 0.180, 0.020, 32);
    for (let f = 0; f < 18; f++) {
      const a = (f / 18) * Math.PI * 2;
      cylinder(materials.veneer, [colX + Math.cos(a) * 0.174, 0.262, colZ + Math.sin(a) * 0.174], 0.011, 0.012, 0.395, 7);
    }
    box(smokedBronze, [4.46, 0.480, gz], [0.76, 0.014, 0.11], 0.005);
    add(smokedBronze, createRoundedStadiumSlab(1.10, 0.88, 0.022, 0.22, 0.004), [gx, 0.493, gz]);
    const glassGeo = createRoundedStadiumSlab(1.05, 0.83, 0.018, 0.20, 0.004);
    const glassMesh = new THREE.Mesh(glassGeo, smokedGlass);
    glassMesh.position.copy(seatPoint(gx, 0.498, gz));
    glassMesh.renderOrder = 1;
    scene.add(glassMesh);
  }

  // ---- 3. UNDERSTATED CURATED TABLETOP STYLING ----
  const tier1TopY = 0.423;
  const tier2TopY = 0.507;

  // Stacked Architectural Monographs on the dark marble monolith
  const bookSpecs = [
    { cover: materials.bookCoverA, y: tier1TopY, angle: -0.10, w: 0.54, h: 0.042, d: 0.37, x: 2.52, z: -0.24 },
    { cover: materials.bookCoverB, y: tier1TopY + 0.050, angle: 0.12, w: 0.45, h: 0.034, d: 0.31, x: 2.56, z: -0.26 },
  ];
  for (const b of bookSpecs) {
    box(materials.paperPages, [b.x, b.y + b.h * 0.5 + 0.004, b.z], [b.w - 0.020, b.h, b.d - 0.020], 0.003, [0, b.angle, 0], [1, 1.2]);
    box(b.cover, [b.x, b.y + 0.004, b.z], [b.w, 0.008, b.d], 0.004, [0, b.angle, 0]);
    box(b.cover, [b.x, b.y + b.h + 0.008, b.z], [b.w, 0.008, b.d], 0.004, [0, b.angle, 0]);
    const cosA = Math.cos(b.angle), sinA = Math.sin(b.angle);
    box(b.cover, [b.x - (b.w * 0.5 - 0.005) * cosA, b.y + b.h * 0.5 + 0.006, b.z + (b.w * 0.5 - 0.005) * sinA], [0.011, b.h + 0.014, b.d], 0.004, [0, b.angle, 0]);
  }

  // Sculptural Satin Smoked-Bronze Centerpiece Bowl
  const bowlProfile = [
    [0.0, 0.0], [0.11, 0.0], [0.13, 0.010], [0.185, 0.036], [0.236, 0.094],
    [0.244, 0.116], [0.236, 0.122], [0.222, 0.112], [0.172, 0.050], [0.106, 0.024], [0.0, 0.020],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  add(smokedBronze, new THREE.LatheGeometry(bowlProfile, 56), [3.46, tier1TopY, -0.34]);

  // Hand-Carved Warm Alabaster Scented Candle with gentle flickering flame
  const candleProfile = [
    [0.0, 0.0], [0.058, 0.0], [0.064, 0.014], [0.066, 0.092], [0.062, 0.096],
    [0.053, 0.096], [0.051, 0.074], [0.0, 0.074],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  add(alabaster, new THREE.LatheGeometry(candleProfile, 36), [3.16, tier1TopY, 0.02]);
  cylinder(smokedBronze, [3.16, tier1TopY + 0.008, 0.02], 0.066, 0.066, 0.016, 36);
  cylinder(materials.stoneware, [3.16, tier1TopY + 0.075, 0.02], 0.050, 0.050, 0.008, 24);
  cylinder(materials.darkCeramic, [3.16, tier1TopY+.086, .02], .0014, .0017, .016, 8);
  const flameMat = new THREE.MeshBasicMaterial({ vertexColors:true });
  const flameGeo = new THREE.SphereGeometry(.008, 14, 12);
  const flameVertices = flameGeo.getAttribute('position');
  const heat = new THREE.BufferAttribute(new Float32Array(flameVertices.count*3),3);
  for (let i=0; i<flameVertices.count; i++) {
    const t = .5+.5*flameVertices.getY(i)/.008;
    const width = 1.14-.92*t;
    const core = Math.sin(Math.PI*t);
    flameVertices.setXYZ(i,flameVertices.getX(i)*width+.003*t*t,.038*(t-.5),flameVertices.getZ(i)*width);
    heat.setXYZ(i, .6+5*core, .27+2.3*core, .1+.54*core+.82*(1-t)**6);
  }
  flameGeo.setAttribute('color',heat);
  const candleFlame = new THREE.Mesh(flameGeo, flameMat);
  const candleWorld = seatPoint(3.16, tier1TopY + 0.109, 0.02);
  candleFlame.position.copy(candleWorld);
  scene.add(candleFlame);

  const candleLight = new THREE.PointLight(0xffa452, .095, 1.3, 2);
  candleLight.position.set(candleWorld.x, candleWorld.y + 0.06, candleWorld.z);
  scene.add(candleLight);
  disposableMaterials.push(flameMat);

  // On Elevated Smoked-Glass Tier: Cut-Crystal Whisky Decanter & Heavy-Base Rocks Glass on a Dark-Bronze Tray
  add(smokedBronze, createRoundedStadiumSlab(0.44, 0.28, 0.014, 0.05, 0.003), [4.38, tier2TopY + 0.007, -0.36]);
  add(materials.darkCeramic, createRoundedStadiumSlab(0.41, 0.25, 0.008, 0.045, 0.002), [4.38, tier2TopY + 0.013, -0.36]);

  const crystalGlass = new THREE.MeshPhysicalMaterial({
    color: '#8494a2',
    roughness: 0.03,
    metalness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    opacity: 0.16,
    transparent: true,
    depthWrite: false,
    envMapIntensity: 2.3,
    side: THREE.DoubleSide,
  });
  // Preserve bright, narrow window reflections at the rim of the crystal
  // while transmitting the colour underneath through the face.
  crystalGlass.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
      float cosine=abs(dot(normal,normalize(vViewPosition)));
      float edge=pow(1.-clamp(cosine,0.,1.),3.);
      diffuseColor.a+=.66*edge;
      outgoingLight+=vec3(.19,.23,.26)*edge;
      #include <opaque_fragment>`);
  };
  const whiskyMat = new THREE.MeshPhysicalMaterial({
    color: '#893502',
    emissive: new THREE.Color('#592101'),
    emissiveIntensity: 0.39,
    roughness: 0.10,
    metalness: 0.02,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    opacity: 0.88,
    transparent: true,
    envMapIntensity: .74,
  });
  whiskyMat.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `
      float path=1./max(.16,abs(dot(normal,normalize(vViewPosition))));
      vec3 transmitted=exp(-vec3(.21,.75,1.65)*path);
      outgoingLight=outgoingLight*transmitted+vec3(.12,.064,.014)*transmitted;
      diffuseColor.a=1.-.24*transmitted.r;
      #include <opaque_fragment>`);
  };
  const iceMat = new THREE.MeshPhysicalMaterial({
    color: '#eef8ff',
    roughness: 0.09,
    metalness: 0.05,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    opacity: 0.65,
    transparent: true,
    envMapIntensity: 1.8,
  });
  disposableMaterials.push(crystalGlass, whiskyMat, iceMat);

  const trayTopY = tier2TopY + 0.018;
  const decX = 4.28, decZ = -0.37;
  const decBody = new THREE.Mesh(new RoundedBoxGeometry(0.112, 0.142, 0.112, 3, 0.012), crystalGlass);
  decBody.position.copy(seatPoint(decX, trayTopY + 0.072, decZ));
  decBody.rotation.y = 0.22;
  decBody.renderOrder = 3;
  scene.add(decBody);

  const decWhisky = new THREE.Mesh(new RoundedBoxGeometry(0.094, 0.082, 0.094, 2, 0.008), whiskyMat);
  decWhisky.position.copy(seatPoint(decX, trayTopY + 0.052, decZ));
  decWhisky.rotation.y = 0.22;
  decWhisky.renderOrder = 2;
  scene.add(decWhisky);

  const decNeck = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.027, 0.042, 24), crystalGlass);
  decNeck.position.copy(seatPoint(decX, trayTopY + 0.162, decZ));
  decNeck.renderOrder = 3;
  scene.add(decNeck);
  cylinder(smokedBronze, [decX, trayTopY + 0.148, decZ], 0.028, 0.028, 0.009, 24);

  const decStopper = new THREE.Mesh(new RoundedBoxGeometry(.060,.04,.060,3,.007), crystalGlass);
  decStopper.position.copy(seatPoint(decX, trayTopY + 0.200, decZ));
  decStopper.rotation.y = 0.22;
  decStopper.renderOrder = 3;
  scene.add(decStopper);

  const glX = 4.48, glZ = -0.33;
  const tumblerProfile = [
    [0.0, 0.0], [0.048, 0.0], [0.052, 0.004], [0.0525, 0.012],
    [0.051, 0.014], [0.053, 0.016], [0.058, 0.094], [0.058, 0.099],
    [0.053, 0.100], [0.052, 0.093], [0.045, 0.022], [0.0, 0.020],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const glassMesh = new THREE.Mesh(new THREE.LatheGeometry(tumblerProfile, 40), crystalGlass);
  glassMesh.position.copy(seatPoint(glX, trayTopY, glZ));
  glassMesh.renderOrder = 3;
  scene.add(glassMesh);

  const drinkMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.049, 0.045, 0.034, 36), whiskyMat);
  drinkMesh.position.copy(seatPoint(glX, trayTopY + 0.038, glZ));
  drinkMesh.renderOrder = 2;
  scene.add(drinkMesh);

  const iceMesh = new THREE.Mesh(new RoundedBoxGeometry(0.030, 0.026, 0.030, 3, 0.005), iceMat);
  iceMesh.position.copy(seatPoint(glX - 0.004, trayTopY + 0.046, glZ - 0.002));
  iceMesh.rotation.set(0.24, 0.58, -0.19);
  iceMesh.renderOrder = 2;
  scene.add(iceMesh);

  return {
    candleFlame,
    candleLight,
    cushion: tailoredCushion,
    dispose() {
      disposableMaterials.forEach(m => m.dispose());
    },
  };
}
