import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { floorScale, heightScale } from './roomDimensions';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

type Bounds = [number, number, number, number];

// Keep the seating at furniture scale inside the wider architectural shell.
const seatingAngle = .57;
const seating = new THREE.Matrix4().makeTranslation(2.02,0,-.96)
  .multiply(new THREE.Matrix4().makeRotationY(seatingAngle))
  .multiply(new THREE.Matrix4().makeTranslation(-4,0,-2.14));
const seatPoint = (x:number,y:number,z:number) => new THREE.Vector3(x,y,z).applyMatrix4(seating);
export const seatedEye = seatPoint(3.66,1.51,1.51);
const seatBounds: Bounds[] = [
  [1.38, 6.62, 1.25, 2.96], [5.49, 6.62, -.18, 1.25],
  [2.15, 4.76, -.82, .27], [-1.38, .02, -.38, 1.11],
  [6.95, 7.81, 1.02, 1.88],
];
export const furnitureBounds: Bounds[] = [
  ...seatBounds.map(([x0,x1,z0,z1]): Bounds => {
    const corners = [seatPoint(x0,0,z0),seatPoint(x0,0,z1),seatPoint(x1,0,z0),seatPoint(x1,0,z1)];
    const x = corners.map(p => p.x), z = corners.map(p => p.z);
    return [Math.min(...x),Math.max(...x),Math.min(...z),Math.max(...z)];
  }),
  [8.84, 9.91, -.18, 4.6].map(v => v * floorScale) as Bounds,
  [-7.95, -3.35, 5.26, 5.99].map(v => v * floorScale) as Bounds,
  [8.97, 9.77, -4.6, -2.0].map(v => v * floorScale) as Bounds,
  [8.57, 9.55, -5.61, -4.83].map(v => v * floorScale) as Bounds,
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

export function buildInterior(scene: THREE.Scene) {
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
    color: '#a8988a', map: texture('brown_leather_diff', true), normalMap: texture('brown_leather_nor', false),
    roughnessMap: texture('brown_leather_arm', false),
    normalScale: new THREE.Vector2(.32, .32), roughness: .69, clearcoat: .14, clearcoatRoughness: .48,
  });
  const seam = mat('#715042', .62);
  const thread = mat('#716358', .79);
  const cloth = mat('#9b8b79', .9);
  cloth.map = texture('rough_linen_diff', true);
  const rug = mat('#8a8784', .96);
  rug.map = texture('poly_wool_herringbone_diff', true);
  rug.normalMap = texture('poly_wool_herringbone_nor', false);
  rug.normalScale.set(.5,.5);
  rug.envMapIntensity = .34;
  // ambientCG Marble 016 (CC0): https://ambientcg.com/view?id=Marble016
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
    map: stoneColor, roughnessMap: stoneRoughness, normalMap: stoneAsset('marble-normal'),
    color: '#9e9490', normalScale: new THREE.Vector2(.3,.3), roughness: .91,
    clearcoat: .075, clearcoatRoughness: .31, envMapIntensity: .22,
  });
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
  const marble = mat('#978b7f', .38, .024);
  marble.map = stoneColor;
  marble.roughnessMap = stoneRoughness;
  const obj = new THREE.Object3D();
  const shellScale = new THREE.Matrix4().makeScale(floorScale,heightScale,floorScale);
  let buildingSeating = false;
  function add(material: Material, g: THREE.BufferGeometry, pos: Vec, rotation: Vec = [0, 0, 0], uv: [number, number] = [1, 1]) {
    obj.position.set(...pos);
    obj.rotation.set(...rotation);
    obj.updateMatrix();
    g.applyMatrix4(obj.matrix);
    g.applyMatrix4(buildingSeating ? seating : shellScale);
    const result = g.index ? g.toNonIndexed() : g;
    const attr = result.getAttribute('uv');
    if (uv[0] !== 1 || uv[1] !== 1) for (let i = 0; i < attr.count; i++) attr.setXY(i, attr.getX(i) * uv[0], attr.getY(i) * uv[1]);
    const group = batches.get(material);
    if (group) group.push(result);
    else batches.set(material, [result]);
    if (result !== g) g.dispose();
  }
  function box(m: Material, p: Vec, size: Vec, radius = 0, rot: Vec = [0, 0, 0], uv: [number, number] = [1, 1]) {
    const geo = radius ? new RoundedBoxGeometry(...size, 3, radius) : new THREE.BoxGeometry(...size);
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
  for (let row = 0; row < 6; row++) for (let col = 0; col < 8; col++) {
    const x = -8.88125 + col * 2.5375, z = -5.125 + row * 2.05;
    const offset = ((row * 11 + col * 7) % 13) / 24;
    const slab = new THREE.BoxGeometry(2.531,.016,2.044);
    const uv = slab.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) {
      const u = uv.getX(i), v = uv.getY(i);
      uv.setXY(i, offset + ((row + col) % 2 ? 1 - u : u) * .55, .31 + v * .46 + offset * .53);
    }
    add(floor,slab,[x,-.008,z]);
  }
  box(concrete, [0, 6.53, 0], [20.35, .26, 12.25], 0, [0, 0, 0], [4, 2]);
  for (const x of [-10, -5.45, 5.45, 10]) box(dark, [x, 3.2, -6.04], [.065, 6.4, .135]);
  for (const z of [-2, 2, 6]) box(dark, [-10.03, 3.2, z], [.135, 6.4, .06]);
  for (const y of [.033, 5.49, 6.34]) {
    box(dark, [0, y, -6.04], [20.12, .055, .12]);
    box(dark, [-10.03, y, 0], [.12, .07, 12.12]);
  }
  // Low-iron glazing catches a grazing reflection while leaving the ocean in view.
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x7392aa, envMapIntensity: .23, metalness: .72, roughness: .11,
    opacity: .095, transparent: true, depthWrite: false, side: THREE.FrontSide,
  });
  add(glass,new THREE.PlaneGeometry(19.94,6.24),[0,3.2,-6.009]);
  add(glass,new THREE.PlaneGeometry(12,6.24),[-10,3.2,0],[0,Math.PI/2,0]);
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
  groundShadow(-.67, .38, 1.84, 1.84);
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
      const corner = Math.abs(nx) ** 4 * Math.abs(axis) ** 4;
      const folds = corner * (.005 * Math.sin(nx * 25 - axis * 8) + .002 * Math.sin(nx * 48 + axis * 17));
      const center = (1 - nx*nx) * (1 - axis*axis);
      const crown = .031 * center + folds;
      positions.setXYZ(i, nx*w/2, ny*(h/2 + (isBack ? 0 : crown)), nz*(d/2 + (isBack ? crown : 0)));
    }
    g.computeVertexNormals();
    add(m, g, p, [tilt, yaw, 0], [3.3, 2.6]);
    // Dashed saddle stitches run at the front edge of each back cushion.
    if (isBack && m === leather) {
      const rot = new THREE.Euler(tilt,yaw,0);
      const origin = new THREE.Vector3(...p);
      const vertices: number[] = [], normals: number[] = [], uvs: number[] = [];
      const n = 276;
      const point = (step: number, inset: number) => {
        const a = step / n * Math.PI * 2, u = flat(Math.cos(a), .4), v = flat(Math.sin(a), .4);
        const px = .90 * u, py = .89 * v;
        // Match the superellipsoid surface to place the thread directly on its hide.
        const z = (Math.max(0,1-Math.abs(px)**(2/.26)-Math.abs(py)**(2/.34)))**(.30/2);
        return new THREE.Vector3(px*(w/2-inset),py*(h/2-inset),-z*(d/2+.032*(1-px*px)*(1-py*py))-.005)
          .applyEuler(rot).add(origin);
      };
      for (let k = 0; k < n; k++) {
        const a=point(k,0), b=point(k+.54,0), c=point(k,.0045), e=point(k+.54,.0045);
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
  // Overlapping stone and bronze tables, a ceramic bowl and linen-bound books.
  box(black, [3.43, .24, -.28], [1.75, .39, .68], .025);
  box(bronze, [3.43, .435, -.28], [2.52, .026, 1.04], .012);
  box(marble, [3.43, .498, -.28], [2.61, .105, 1.08], .026);
  for (let j = 0; j < 2; j++) {
    box(j ? cloth : black, [2.83, .578 + j * .06, -.26], [.57, .052, .365], .009, [0, -.12 + j * .17, 0]);
  }
  const stemGlass = new THREE.MeshPhysicalMaterial({
    color: '#b4ccd3', roughness: .12, metalness: .3, transparent: true, opacity: .30, depthWrite: false,
  });
  const tumbler = [[.057,0],[.059,.003],[.066,.102],[.067,.106],[.063,.108],[.062,.103],[.054,.01],[.001,.01]];
  add(stemGlass,new THREE.LatheGeometry(tumbler.map(([r,y])=>new THREE.Vector2(r,y)),32),[4.36,.554,-.48]);
  const drink = mat('#813a17', .25, .10);
  cylinder(drink,[4.36,.577,-.48],.057,.055,.035,32);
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
  // Brass-lit framed works on the walnut walls, using the exchange gallery masters.
  function framedArt(file: string, x: number, y: number, z: number, w: number, h: number, side: boolean) {
    const matboard = mat('#53422f',.66);
    const art = new THREE.MeshStandardMaterial({roughness:.81,envMapIntensity:.23,emissive:0xffffff,emissiveIntensity:.15});
    art.map = textureLoader.load('/3d/exchange-floor/art/' + file + '-1k.webp');
    art.map.colorSpace = THREE.SRGBColorSpace;
    art.map.anisotropy = 8;
    art.emissiveMap = art.map;
    const rot:Vec=[0,side ? -Math.PI/2 : Math.PI,0];
    box(bronze,[x,y,z],[w+.16,h+.16,.064],.014,rot);
    box(matboard,[x-(side?.045:0),y,z-(side?0:.045)],[w+.065,h+.065,.03],.006,rot);
    add(art,new THREE.PlaneGeometry(w,h),[x-(side?.065:0),y,z-(side?0:.065)],rot);
    box(amber,[x-(side?.17:0),y+h*.5+.16,z-(side?0:.17)],[w*.61,.011,.038],.004,rot);
    add(wash,new THREE.PlaneGeometry(w+.15,h+.48),[x-(side?.068:0),y,z-(side?0:.068)],rot);
  }
  framedArt('starry-night',9.907,2.16,-3.28,2.3,1.82,true);
  framedArt('water-lilies',3.22,1.93,5.898,2.8,1.43,false);
  // Brass legs and a deep upholstered seat beneath the side gallery.
  box(veneer,[9.34,.45,-3.32],[.78,.16,2.48],.039);
  box(cloth,[9.34,.59,-3.32],[.74,.19,2.45],.084);
  for (const dz of [-1.08,1.08]) box(bronze,[9.34,.232,-3.32+dz],[.55,.44,.075],.024);
  box(black,[9.06,.44,-5.22],[.91,.88,.72],.033);
  box(marble,[9.06,.89,-5.22],[.94,.065,.76],.014);
  groundShadow(9.06,-5.22,1.45,1.14);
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
  const readingLamp = seatPoint(7.38,1.62,1.45);
  for (const [x, y, z, intensity] of [[readingLamp.x, readingLamp.y, readingLamp.z, 22], [-5.8, 3.1, 4.5, 30], [9.3, 3.25, -2.7, 46]]) {
    const light = new THREE.PointLight(0xffc28b, intensity, 14, 2);
    light.position.set(x, y, z); scene.add(light);
  }
  for (const [material, parts] of batches) {
    const combined = mergeGeometries(parts);
    if (!combined) throw new Error('Wave Zone interior geometry merge failed');
    parts.forEach(g => g.dispose());
    const mesh = new THREE.Mesh(combined, material);
    mesh.name = 'Wave Zone interior';
    if (material === glass) mesh.renderOrder = 3;
    scene.add(mesh);
  }
  const controller = new AbortController();
  const gltf = new GLTFLoader();
  function prop(file: string, place: (object: THREE.Group) => void) {
    void fetch('/3d/wave-zone/' + file + '.glb', {signal: controller.signal})
    .then(r => {
      if (!r.ok) throw new Error(file + ' unavailable');
      return r.arrayBuffer();
    })
    .then(data => gltf.parseAsync(data,''))
    .then(({scene: object}) => {
      if (controller.signal.aborted) {
        object.traverse(object => {
          if (!(object instanceof THREE.Mesh)) return;
          object.geometry.dispose();
          for (const material of ([] as THREE.Material[]).concat(object.material)) {
            for (const item of Object.values(material)) if (item instanceof THREE.Texture) item.dispose();
            material.dispose();
          }
        });
        return;
      }
      place(object);
      scene.add(object);
    }).catch(error => { if (!controller.signal.aborted) console.warn('Wave Zone asset', error); });
  }
  // Poly Haven CC0 models. Keep original curved surfaces and scanned material maps.
  prop('lounge-chair', chair => {
    chair.position.copy(seatPoint(-.68,0,.35));
    chair.rotation.y = 2.73 + seatingAngle;
  });
  prop('bronze-whale', whale => {
    const bounds=new THREE.Box3().setFromObject(whale);
    const center=bounds.getCenter(new THREE.Vector3());
    const scale=1.05 / bounds.getSize(new THREE.Vector3()).length();
    whale.scale.setScalar(scale);
    whale.position.set(9.06*floorScale-center.x*scale,.925*heightScale-bounds.min.y*scale,-5.22*floorScale-center.z*scale);
  });
  return () => controller.abort();
}
