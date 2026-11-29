import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

type Bounds = [number, number, number, number];

// A quarter-turn around (4, .8) on the lounge floor.
const seatBounds: Bounds[] = [
  [1.38, 6.62, 1.25, 2.96], [5.49, 6.62, -.18, 1.25],
  [2.15, 4.76, -.82, .27], [-.98, .32, -.50, .89],
  [6.95, 7.81, 1.02, 1.88],
];
export const furnitureBounds: Bounds[] = [
  ...seatBounds.map(([x0,x1,z0,z1]): Bounds => [3.2+z0,3.2+z1,4.8-x1,4.8-x0]),
  [8.84, 9.91, -.18, 4.6],
  [-7.95, -3.35, 5.26, 5.99],
];

type Vec = [number, number, number];
type Material = THREE.Material;
// Production serves these existing material textures through its static asset manifest.
const assetRoot = '/3d/walk/tex/';

function canvasTexture(width: number, height: number, paint: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) paint(ctx);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// Bright rectangles are the warm interior light troughs reflected in brushed metal,
// leather and stone. The cool front of the panorama corresponds to the glazing.
function lightProbe() {
  const width = 128, height = 64;
  const data = new Uint16Array(width * height * 4);
  const half = THREE.DataUtils.toHalfFloat;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const u = x / width, v = y / height;
    const window = Math.exp(-Math.pow((u - .27) / .19, 4) - Math.pow((v - .55) / .12, 4));
    const lamp = Math.exp(-Math.pow((u - .84) / .021, 2) - Math.pow((v - .55) / .11, 4)) * 5;
    const cove = Math.exp(-Math.pow((v - .68) / .02, 2)) * Math.max(0, Math.cos(2 * Math.PI * (u - .78))) * 3;
    const warm = lamp + cove;
    const i = 4 * (y * width + x);
    data[i] = half(.09 + .39 * window + warm);
    data[i + 1] = half(.085 + .65 * window + warm * .67);
    data[i + 2] = half(.09 + window + warm * .38);
    data[i + 3] = half(1);
  }
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.needsUpdate = true;
  texture.name = 'Wave Zone architectural reflections';
  return texture;
}

export function buildInterior(scene: THREE.Scene): void {
  if (!scene.environment) scene.environment = lightProbe();
  const batches = new Map<Material, THREE.BufferGeometry[]>();
  const textureLoader = new THREE.TextureLoader();
  const texture = (file: string, color: boolean) => {
    const t = textureLoader.load(assetRoot + file + '.webp');
    if (color) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    return t;
  };
  const mat = (color: THREE.ColorRepresentation, roughness = .5, metalness = 0) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness });
  const veneer = mat('#98785f', .43);
  veneer.map = texture('walnut_veneer_diff', true);
  const leather = new THREE.MeshPhysicalMaterial({
    color: '#ccbfbd', map: texture('brown_leather_diff', true), normalMap: texture('brown_leather_nor', false),
    normalScale: new THREE.Vector2(.49, .49), roughness: .51, clearcoat: .24, clearcoatRoughness: .48,
  });
  const seam = mat('#715042', .62);
  const thread = mat('#b1987f', .75);
  const cloth = mat('#9b8b79', .9);
  cloth.map = texture('rough_linen_diff', true);
  const rug = mat('#c9b5a4', .96);
  rug.map = texture('poly_wool_herringbone_diff', true);
  rug.normalMap = texture('poly_wool_herringbone_nor', false);
  rug.normalScale.set(.5,.5);
  rug.envMapIntensity = .34;
  const terrazzo = mat('#ababac', .88, .025);
  terrazzo.roughnessMap = texture('granite_tile_arm', false);
  terrazzo.envMapIntensity = .32;
  terrazzo.map = texture('granite_tile_diff', true);
  const concrete = mat('#87827e', .79);
  const concreteMap = canvasTexture(384, 384, ctx => {
    const pixels = ctx.createImageData(384, 384);
    let grain = 19;
    for (let y = 0; y < 384; y++) for (let x = 0; x < 384; x++) {
      grain = (Math.imul(grain, 1664525) + 1013904223) >>> 0;
      const v = 168 + (grain / 4294967296 - .5) * 15 + 2 * Math.sin(x / 15 + Math.sin(y / 35));
      const i = (y * 384 + x) * 4;
      pixels.data.set([v, v - 2, v - 4, 255], i);
    }
    ctx.putImageData(pixels, 0, 0);
    ctx.fillStyle = 'rgba(37,35,34,.23)';
    ctx.fillRect(0, 0, 384, 1); ctx.fillRect(0, 0, 1, 384);
    for (const x of [45, 339]) for (const y of [42, 342]) {
      ctx.beginPath(); ctx.arc(x, y, 1.55, 0, Math.PI * 2); ctx.fill();
    }
  });
  concreteMap.wrapS = concreteMap.wrapT = THREE.RepeatWrapping;
  concrete.map = concreteMap;
  const dark = mat('#282b2d', .37, .55);
  const bronze = mat('#b18e65', .31, .72);
  const ivory = mat('#d4c4a8', .55);
  const black = mat('#242325', .48);
  const amber = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.37, .69) });
  const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(4.2, 2.7, 1.55) });
  const stoneTexture = canvasTexture(512, 512, ctx => {
    ctx.fillStyle = '#302e30'; ctx.fillRect(0, 0, 512, 512);
    let seed = 71;
    const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < 5500; i++) {
      ctx.fillStyle = random() > .5 ? 'rgba(210,197,184,.035)' : 'rgba(0,0,0,.055)';
      ctx.fillRect(random() * 512, random() * 512, random() * 5 + 1, 1);
    }
    for (let i = 0; i < 26; i++) {
      let x = random() * 800 - 230, y = random() * 700 - 160;
      const length = 10 + random() * 42, phase = random() * 6;
      ctx.beginPath(); ctx.moveTo(x, y);
      for (let step = 0; step < length; step++) {
        x += 3 + random() * 7;
        y += -3.8 + Math.sin(step * .37 + phase) * 4 + (random() - .5) * 5;
        ctx.lineTo(x, y);
      }
      ctx.lineWidth = .35 + random() * 1.2; ctx.strokeStyle = 'rgba(218,202,174,' + (.09 + random() * .39) + ')';
      ctx.stroke();
    }
  });
  stoneTexture.wrapS = stoneTexture.wrapT = THREE.RepeatWrapping;
  const marble = mat('#e1d7c8', .24, .04);
  marble.map = stoneTexture;
  const obj = new THREE.Object3D();
  const seatingRotation = new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(3.2,0,4.8);
  let buildingSeating = false;
  function add(material: Material, g: THREE.BufferGeometry, pos: Vec, rotation: Vec = [0, 0, 0], uv: [number, number] = [1, 1]) {
    obj.position.set(...pos);
    obj.rotation.set(...rotation);
    obj.updateMatrix();
    g.applyMatrix4(obj.matrix);
    if (buildingSeating) g.applyMatrix4(seatingRotation);
    const result = g.index ? g.toNonIndexed() : g;
    const attr = result.getAttribute('uv');
    if (uv[0] !== 1 || uv[1] !== 1) for (let i = 0; i < attr.count; i++) attr.setXY(i, attr.getX(i) * uv[0], attr.getY(i) * uv[1]);
    const group = batches.get(material);
    if (group) group.push(result);
    else batches.set(material, [result]);
    if (result !== g) g.dispose();
  }
  function box(m: Material, p: Vec, size: Vec, radius = 0, rot: Vec = [0, 0, 0], uv: [number, number] = [1, 1]) {
    const geo = radius ? new RoundedBoxGeometry(...size, 2, radius) : new THREE.BoxGeometry(...size);
    add(m, geo, p, rot, uv);
  }
  function cylinder(m: Material, p: Vec, top: number, base: number, h: number, sides = 32) {
    add(m, new THREE.CylinderGeometry(top, base, h, sides), p);
  }
  function path(m: Material, points: THREE.Vector3[], radius: number, closed = false) {
    const curve = new THREE.CatmullRomCurve3(points, closed, 'centripetal');
    add(m, new THREE.TubeGeometry(curve, points.length * 2, radius, 5, closed), [0, 0, 0]);
  }
  const radialTexture = canvasTexture(128, 128, ctx => {
    const gradient = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
    gradient.addColorStop(0, 'rgba(0,0,0,.88)');
    gradient.addColorStop(.58, 'rgba(0,0,0,.7)');
    gradient.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gradient; ctx.fillRect(0, 0, 128, 128);
  });
  const shadow = new THREE.MeshBasicMaterial({ map: radialTexture, transparent: true, depthWrite: false, toneMapped: false });
  function groundShadow(x: number, z: number, w: number, d: number, height = .011) {
    add(shadow, new THREE.PlaneGeometry(w, d), [x, height, z], [-Math.PI / 2, 0, 0]);
  }
  // Recessed perimeter tracks, low window sills and full-height glazing mullions.
  box(black, [0,-.11,0], [20.3,.20,12.3]);
  // A narrow recessed grout joint preserves the outline of each stone slab
  // even when the moon reflection traverses the floor at a grazing angle.
  for (let row = 0; row < 8; row++) for (let col = 0; col < 10; col++) {
    const x = -9.135 + col * 2.03, z = -5.38125 + row * 1.5375;
    const offset = ((row * 11 + col * 7) % 13) / 24;
    const slab = new THREE.BoxGeometry(2.014,.016,1.522);
    const uv = slab.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i,.12 + (uv.getX(i) * .18 + offset),.12 + (uv.getY(i) * .13 + offset * .4));
    }
    add(terrazzo,slab,[x,-.008,z]);
  }
  box(concrete, [0, 6.53, 0], [20.35, .26, 12.25], 0, [0, 0, 0], [4, 2]);
  for (const x of [-10, -10 / 3, 10 / 3, 10]) box(dark, [x, 3.2, -6.04], [.065, 6.4, .135]);
  for (const z of [-2, 2, 6]) box(dark, [-10.03, 3.2, z], [.135, 6.4, .06]);
  for (const y of [.047, 4.84, 6.34]) {
    box(dark, [0, y, -6.04], [20.12, .07, .12]);
    box(dark, [-10.03, y, 0], [.12, .07, 12.12]);
  }
  // Shadow gaps between the individually veneered doors break up the long wall.
  box(black, [10.09, 3.2, 0], [.18, 6.44, 12.18]);
  box(black, [0, 3.2, 6.09], [20.18, 6.44, .18]);
  for (let i = 0; i < 15; i++) box(veneer, [9.982, 1.63, -5.6 + i * .8], [.055, 3.22, .793], 0, [0, 0, 0], [.75, 1]);
  for (let i = 0; i < 20; i++) box(veneer, [-9.5 + i, 1.63, 5.982], [.99, 3.22, .055]);
  for (let i = 0; i < 5; i++) box(marble, [9.98, 4.36, -4.8 + i * 2.4], [.11, 2.13, 2.392], 0, [0, i % 2 * Math.PI, 0], [.55 + .07 * i, .72 + .08 * i]);
  for (let i = 0; i < 7; i++) box(marble, [-8.57 + i * 2.856, 4.36, 5.95], [2.845, 2.13, .11], 0, [0, i % 2 * Math.PI, 0], [.83 + i * .04, .73 + i * .05]);
  box(concrete, [10.02, 5.93, 0], [.12, .94, 12], 0, [0, 0, 0], [3, 1]);
  box(concrete, [0, 5.93, 5.99], [20.1, .94, .12], 0, [0, 0, 0], [4, 1]);
  const washTexture = canvasTexture(8, 128, ctx => {
    const gradient = ctx.createLinearGradient(0, 0, 0, 128);
    gradient.addColorStop(0, 'rgba(255,186,107,.36)');
    gradient.addColorStop(.16, 'rgba(255,181,97,.16)');
    gradient.addColorStop(.53, 'rgba(255,151,75,.045)');
    gradient.addColorStop(1, 'rgba(255,130,45,0)');
    ctx.fillStyle = gradient; ctx.fillRect(0, 0, 8, 128);
  });
  const wash = new THREE.MeshBasicMaterial({ map: washTexture, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  for (const [y, h] of [[3.27, 1.24], [6.38, .9]]) {
    box(amber, [0, y, 5.884], [20.02, .016, .025]);
    box(amber, [9.91, y, 0], [.025, .016, 12]);
    add(wash, new THREE.PlaneGeometry(20, h), [0, y - h / 2, 5.88], [0, Math.PI, 0]);
    add(wash, new THREE.PlaneGeometry(12, h), [9.905, y - h / 2, 0], [0, -Math.PI / 2, 0]);
  }
  // Recessed downlights have a dark baffle with the luminous face set inside.
  for (const x of [-7.8, -3.9, 0, 3.9, 7.8]) for (const z of [-3.75, 3.75]) {
    cylinder(dark, [x, 6.38, z], .087, .087, .04);
    cylinder(glow, [x, 6.357, z], .047, .047, .006);
  }
  buildingSeating = true;
  box(rug, [3.5, .017, .8], [7.75, .032, 4.68], .014, [0, 0, 0], [8, 5]);
  const rugY = .038;
  groundShadow(4, 2.05, 6.15, 2.3, rugY);
  groundShadow(6.05, .7, 1.74, 2.52, rugY);
  groundShadow(3.43, -.29, 3.35, 1.63, rugY);
  groundShadow(-.28, .18, 1.93, 2.04, rugY);
  // The cushion crown swells from a rounded perimeter. Edge compression leaves
  // small folds in the highlight, while piped seams follow the inflated corners.
  function cushion(m: Material, p: Vec, size: Vec, tilt = 0, yaw = 0, piping = false) {
    const [w, h, d] = size;
    const g = new THREE.SphereGeometry(1, 56, 28);
    const positions = g.getAttribute('position');
    const flat = (n: number, exponent: number) => Math.sign(n) * Math.pow(Math.abs(n),exponent);
    const isBack = d < h;
    for (let i = 0; i < positions.count; i++) {
      const sx = positions.getX(i), sy = positions.getY(i), sz = positions.getZ(i);
      const nx = flat(sx,.26), ny = flat(sy,.34), nz = flat(sz,.30);
      // Localized tuck marks continue diagonally in from the corner seam.
      const axis = isBack ? ny : nz;
      const corner = Math.abs(nx) ** 3 * Math.abs(axis) ** 2;
      const folds = corner * (.012 * Math.sin(nx * 57 - axis * 23) + .006 * Math.sin(nx * 69 + axis * 31));
      const center = (1 - nx*nx) * (1 - axis*axis);
      const crown = .031 * center + folds;
      positions.setXYZ(i, nx*w/2, ny*(h/2 + (isBack ? 0 : crown)), nz*(d/2 + (isBack ? crown : 0)));
    }
    g.computeVertexNormals();
    add(m, g, p, [tilt, yaw, 0], [2.6, 1.5]);
    // Dashed saddle stitches run at the front edge of each back cushion.
    if (isBack && m === leather) {
      const rot = new THREE.Euler(tilt,yaw,0);
      const origin = new THREE.Vector3(...p);
      const vertices: number[] = [], normals: number[] = [], uvs: number[] = [];
      const n = 144;
      const point = (step: number, inset: number) => {
        const a = step / n * Math.PI * 2, u = flat(Math.cos(a), .4), v = flat(Math.sin(a), .4);
        const px = .90 * u, py = .89 * v;
        // Match the superellipsoid surface to place the thread directly on its hide.
        const z = (Math.max(0,1-Math.abs(px)**(2/.26)-Math.abs(py)**(2/.34)))**(.30/2);
        return new THREE.Vector3(px*(w/2-inset),py*(h/2-inset),-z*(d/2+.032*(1-px*px)*(1-py*py))-.005)
          .applyEuler(rot).add(origin);
      };
      for (let k = 0; k < n; k++) {
        const a=point(k,0), b=point(k+.64,0), c=point(k,.0045), e=point(k+.64,.0045);
        for (const v of [a,c,b,b,c,e]) {
          vertices.push(v.x,v.y,v.z); normals.push(0,0,-1); uvs.push(0,0);
        }
      }
      const stitches = new THREE.BufferGeometry();
      stitches.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
      stitches.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
      stitches.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
      add(thread,stitches,[0,0,0]);
    }
    if (!piping) return;
    const points: THREE.Vector3[] = [];
    const euler = new THREE.Euler(tilt, yaw, 0);
    const center = new THREE.Vector3(...p);
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      points.push(new THREE.Vector3(Math.sign(c) * Math.pow(Math.abs(c), .21) * (w / 2 - .012),
        .19 * h, Math.sign(s) * Math.pow(Math.abs(s), .21) * (d / 2 - .012)).applyEuler(euler).add(center));
    }
    path(seam, points, .006, true);
  }
  box(dark, [4, .134, 2.14], [4.92, .20, 1.39], .035);
  box(leather, [4, .305, 2.14], [5.16, .28, 1.59], .085);
  box(leather, [4, .697, 2.79], [5.05, .85, .32], .11, [.07, 0, 0]);
  for (const x of [1.56, 6.43]) cushion(leather, [x, .65, 2.09], [.35, .65, 1.67]);
  for (let i = 0; i < 4; i++) {
    const x = 2.27 + i * 1.15;
    cushion(leather, [x, .514, 1.995], [1.135, .225, 1.18], .018, 0, true);
    cushion(leather, [x, .94, 2.55], [1.13, .756, .295], .18);
  }
  box(dark, [6.02, .136, .64], [.98, .20, 1.54], .04);
  box(leather, [6.02, .30, .64], [1.13, .27, 1.65], .08);
  cushion(leather, [6.02, .52, .64], [1.11, .23, 1.66], .005, 0, true);
  // Two sewn throw pillows. Their corners stay pinched while the filling lifts
  // the face, creating diagonal creases that catch the side light.
  function pillow(p: Vec, scale: number, roll: number, yaw: number) {
    const g = new THREE.SphereGeometry(1, 40, 26);
    const v = g.getAttribute('position');
    const power = (a: number, n: number) => Math.sign(a) * Math.abs(a) ** n;
    for (let i = 0; i < v.count; i++) {
      const u = power(v.getX(i), .43), y = power(v.getY(i), .43), d = v.getZ(i);
      const pinch = Math.abs(u * y);
      const fold = Math.sin((u - y) * 30 + .6) * pinch * pinch * .034;
      v.setXYZ(i, u * scale * (.49 + .08 * y * y), y * scale * (.49 + .09 * u * u),
        power(d,.76) * (.19 - .105 * pinch + fold) * scale);
    }
    g.computeVertexNormals();
    add(cloth, g, p, [.28,yaw,roll], [1.7,1.3]);
  }
  pillow([1.99, .92, 2.27], .72, -.2, -.23);
  pillow([6.02, .91, 2.24], .76, .24, .18);
  // Carved swivel chair on a trumpet pedestal, angled toward the water.
  cylinder(dark, [-.32, .092, .17], .34, .43, .10);
  cylinder(bronze, [-.32, .258, .17], .14, .065, .29);
  cushion(leather, [-.32, .53, .17], [1.05, .27, 1.06], -.03, -.38, true);
  // Continuous moulded shell with a low opening at the front and a tall back.
  const shellPositions: number[] = [], shellUVs: number[] = [], shellIndices: number[] = [];
  const arcSteps = 44, tubeSteps = 16;
  for (let i = 0; i <= arcSteps; i++) {
    const fraction = i / arcSteps;
    const a = (fraction - .5) * Math.PI * 1.29;
    const crown = Math.cos((fraction - .5) * Math.PI) ** .9;
    const height = .35 + .53 * crown, width = .105 + .03 * crown;
    for (let j = 0; j <= tubeSteps; j++) {
      const b = Math.PI * 2 * j / tubeSteps;
      const signed = (v: number, power: number) => Math.sign(v) * Math.abs(v) ** power;
      const y = .65 + crown * .25 + signed(Math.sin(b), .68) * height / 2;
      const radius = .48 + signed(Math.cos(b), .65) * width + (y - .6) * .14;
      shellPositions.push(Math.sin(a) * radius, y, Math.cos(a) * radius * 1.14);
      shellUVs.push(fraction * 3, j / tubeSteps);
      if (i < arcSteps && j < tubeSteps) {
        const k = i * (tubeSteps + 1) + j;
        shellIndices.push(k,k+tubeSteps+1,k+1,k+1,k+tubeSteps+1,k+tubeSteps+2);
      }
    }
  }
  for (let j = 1; j < tubeSteps - 1; j++) {
    shellIndices.push(0,j+1,j);
    const k = arcSteps * (tubeSteps+1);
    shellIndices.push(k,k+j,k+j+1);
  }
  const shell = new THREE.BufferGeometry();
  shell.setAttribute('position',new THREE.Float32BufferAttribute(shellPositions,3));
  shell.setAttribute('uv',new THREE.Float32BufferAttribute(shellUVs,2));
  shell.setIndex(shellIndices); shell.computeVertexNormals();
  add(leather,shell,[-.32,0,.17],[0,-.38,0]);
  // Overlapping stone and bronze tables, a ceramic bowl and linen-bound books.
  box(black, [3.43, .24, -.28], [1.75, .39, .68], .025);
  box(bronze, [3.43, .435, -.28], [2.52, .026, 1.04], .012);
  box(marble, [3.43, .498, -.28], [2.61, .105, 1.08], .026);
  for (let j = 0; j < 2; j++) {
    box(j ? cloth : black, [2.83, .578 + j * .06, -.26], [.57, .052, .365], .009, [0, -.12 + j * .17, 0]);
  }
  const bowl = new THREE.LatheGeometry([[.02,0],[.11,.008],[.16,.027],[.23,.11],[.224,.115],[.153,.045],[.08,.021],[.02,.018]].map(([r,y])=>new THREE.Vector2(r,y)),40);
  add(bronze, bowl, [3.98,.553,-.3]);
  // Fluted bronze side table and mushroom reading lamp with a luminous underside.
  function lamp(x: number, top: number, z: number, scale: number) {
    cylinder(bronze, [x, top + .023 * scale, z], .145 * scale, .16 * scale, .046 * scale);
    cylinder(bronze, [x, top + .19 * scale, z], .024 * scale, .035 * scale, .34 * scale);
    cylinder(glow, [x, top + .365 * scale, z], .218 * scale, .218 * scale, .012 * scale);
    const dome = new THREE.SphereGeometry(.235 * scale, 36, 14, 0, Math.PI * 2, 0, Math.PI / 2);
    dome.scale(1, .66, 1);
    add(bronze, dome, [x, top + .37 * scale, z]);
  }
  cylinder(black, [7.38, .29, 1.45], .255, .31, .54);
  for (let i = 0; i < 36; i++) {
    const a = i * Math.PI / 18;
    cylinder(bronze,[7.38 + Math.cos(a) * .274,.29,1.45 + Math.sin(a) * .274],.012,.012,.52,6);
  }
  cylinder(marble, [7.38,.588,1.45], .43, .423, .058);
  lamp(7.38, .62, 1.45, 1.4);
  groundShadow(7.38,1.45,1.14,1.14);
  buildingSeating = false;
  // Built-in credenza and wall-mounted brass relief. Thin rods cast a ripple profile.
  box(veneer, [9.43,.49,2.2], [.89,.76,4.72], .026);
  box(marble, [9.39,.919,2.2], [1.01,.095,4.79], .02);
  for (let i = 0; i < 4; i++) box(bronze,[8.973,.64,.54 + i * 1.12],[.026,.023,.31]);
  for (let i = 0; i < 91; i++) {
    const t = i / 90;
    const envelope = Math.sin(Math.PI * t) ** .65;
    const height = .05 + envelope * (.27 + .54 * Math.pow(Math.sin(6.7 * t + .5),2));
    const center = 2.08 + envelope * (.20 * Math.sin(10 * t) + .13 * Math.sin(17 * t));
    box(bronze, [9.87,center, -.1 + 4.65 * t], [.065,height,.022]);
  }
  // Long recessed book console along the rear wall.
  box(black, [-5.65,.42,5.63], [4.6,.71,.68], .025);
  box(marble, [-5.65,.81,5.62], [4.65,.09,.75], .026);
  lamp(-7.28, .86, 5.6, 1.35);
  const vaseShape = [[0,0],[.12,0],[.14,.04],[.16,.15],[.14,.25],[.085,.30],[.062,.38],[.067,.40],[.055,.401],[.052,.38]];
  add(ivory, new THREE.LatheGeometry(vaseShape.map(([r,y])=>new THREE.Vector2(r,y)),36),[-4.54,.862,5.62]);
  for (let i = 0; i < 3; i++) box(i % 2 ? ivory : cloth, [-5.72,.884 + i * .061,5.59],[.66,.057,.38],.008,[0,.08 - i * .06,0]);
  // A recessed walnut gallery above the console gives the rear wall depth.
  box(black, [-5.66, 1.94, 5.89], [4.66, 2.06, .09]);
  for (const x of [-7.95, -3.37]) box(veneer,[x,1.94,5.66],[.085,2.11,.49]);
  for (const y of [1.70,2.95]) {
    box(veneer,[-5.66,y,5.66],[4.65,.085,.49]);
    box(amber,[-5.66,y-.048,5.57],[4.45,.009,.016]);
  }
  const bookWidths = [.11,.055,.08,.09,.052,.12,.068,.075];
  let bookX = -7.56;
  for (let i = 0; i < bookWidths.length; i++) {
    const w = bookWidths[i], h = .32 + .075 * Math.sin(i*2.4);
    box(i % 3 === 1 ? cloth : i % 3 === 2 ? black : ivory,
      [bookX+w/2,1.746+h/2,5.68], [w,h,.27],.005);
    box(bronze,[bookX+w/2,1.82,5.543],[w*.63,.008,.003]);
    bookX += w+.006;
  }
  const tallVase = new THREE.LatheGeometry(vaseShape.map(([r,y])=>new THREE.Vector2(r*1.15,y*1.47)),36);
  add(black,tallVase,[-5.05,1.745,5.66]);
  // Fine bronze leaf stems break the rigid lines of the gallery.
  for (let i = 0; i < 5; i++) {
    const x = -5.05, z = 5.66, tip = .16*Math.sin(i*2.4), h = .32+.12*Math.cos(i);
    path(bronze,[new THREE.Vector3(x,2.30,z),new THREE.Vector3(x+tip*.36,2.3+h*.5,z-.02),new THREE.Vector3(x+tip,2.30+h,z-.09)],.004);
    for (let j = 1; j <= 3; j++) {
      const g = new THREE.SphereGeometry(1,8,6);
      g.scale(.047,.012,.021);
      add(bronze,g,[x+tip*j/4+.024*(j%2?1:-1),2.3+h*j/4,z-.024*j],[0,.24,.62*(j%2?1:-1)]);
    }
  }
  // A narrow suspended soffit over the cabinetry articulates the tall ceiling.
  box(veneer,[9.12,5.94,.15],[1.67,.15,9.8],.018,[0,0,0],[2.5,1]);
  box(amber,[8.31,5.875,.15],[.016,.012,9.62]);
  for (let i = 0; i < 5; i++) cylinder(glow,[9.0,5.857,-3.8+i*1.9],.043,.043,.014);
  // Warm local illumination complements the moon key supplied by the world.
  for (const [x, y, z, intensity] of [[4.3, 2.4, -2.3, 51], [-5.8, 3.1, 4.5, 42]]) {
    const light = new THREE.PointLight(0xffc28b, intensity, 14, 2);
    light.position.set(x, y, z); scene.add(light);
  }
  for (const [material, parts] of batches) {
    const combined = mergeGeometries(parts);
    if (!combined) throw new Error('Wave Zone interior geometry merge failed');
    parts.forEach(g => g.dispose());
    const mesh = new THREE.Mesh(combined, material);
    mesh.name = 'Wave Zone interior';
    scene.add(mesh);
  }
}
