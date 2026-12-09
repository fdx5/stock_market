import * as THREE from 'three';
import type { LuxurySuiteContext, Vec3Tuple } from './luxurySuite';
import { floorScale } from './roomDimensions';

type Drawing = Pick<LuxurySuiteContext, 'add' | 'box' | 'cylinder' | 'groundShadow'>;
type Finishes = Record<'walnut' | 'bronze' | 'stone' | 'linen' | 'upholstery' | 'opal' | 'ceramic' | 'foliage' | 'rug' | 'binding' | 'amber', THREE.Material>;

const cx = -4.1, cz = 2.05;
const chairs = [-1, 1].flatMap(side =>
  [-1.12, 0, 1.12].map(offset => ({ x: cx + offset, z: cz + side * .96, side })),
);
export const diningBounds = [
  [cx - 1.92, cx + 1.92, cz - .73, cz + .73],
  ...chairs.map(({ x, z }) => [x - .36, x + .36, z - .35, z + .35]),
].map(([a, b, c, d]): [number, number, number, number] => [a * floorScale, b * floorScale, c * floorScale, d * floorScale]);

export function buildDiningRoom({ add, box, cylinder, groundShadow }: Drawing, m: Finishes) {
  function turned(profile: number[][], sides = 48) {
    return new THREE.LatheGeometry(profile.map(([radius, y]) => new THREE.Vector2(radius, y)), sides);
  }
  const oval = (mat: THREE.Material, pos: Vec3Tuple, profile: number[][], width: number, depth: number) =>
    add(mat, turned(profile).scale(width, 1, depth), pos);

  // Oval bound carpet under the dining group, with a narrow double inset border.
  oval(m.binding, [cx, .003, cz], [[0, 0], [1, 0], [1, .015], [0, .015]], 2.92, 1.94);
  const carpet = new THREE.CircleGeometry(1, 80).rotateX(-Math.PI / 2).scale(2.89, 1, 1.91);
  add(m.rug, carpet, [cx, .02, cz]);
  for (const inset of [.08, .105]) {
    const border = new THREE.RingGeometry(.997, 1, 80).rotateX(-Math.PI / 2);
    add(m.binding, border.scale(2.89 - inset, 1, 1.91 - inset), [cx, .021, cz]);
  }

  // Two elliptical timber drums support a reverse-bevelled stone top.
  groundShadow(cx, cz, 4.4, 2.05, .024);
  for (const offset of [-.95, .95]) {
    oval(m.bronze, [cx + offset, 0, cz], [[0, 0], [1, 0], [1, .06], [0, .06]], .39, .34);
    oval(m.walnut, [cx + offset, .06, cz], [[.92, 0], [1, .04], [1, .67], [.92, .72]], .38, .33);
    for (let i = 0;i < 32;i++) {
      const a = i * Math.PI / 16;
      cylinder(m.walnut, [cx + offset + .376 * Math.cos(a), .43, cz + .325 * Math.sin(a)], .018, .018, .68, 8);
    }
  }
  const slab = turned([[0, 0], [.972, 0], [1, .044], [1, .073], [.996, .08], [0, .08]], 96);
  slab.scale(1.92, 1, .73);
  const vertices = slab.getAttribute('position');
  const uv = slab.getAttribute('uv');
  for (let i = 0; i < vertices.count; i++) {
    uv.setXY(i, .5 + vertices.getX(i) / 3.92, .5 + (vertices.getZ(i) + vertices.getY(i)) / 2.62);
  }
  add(m.stone, slab, [cx, .765, cz]);

  // Open-backed tub chairs. The single bentwood band turns around the seat like a horseshoe.
  for (const { x, z, side } of chairs) {
    const angle = side < 0 ? Math.PI : 0;
    groundShadow(x, z, .83, .83, .024);
    for (const dx of [-.22, .22]) for (const dz of [-.20, .20]) {
      const leg = new THREE.CylinderGeometry(.029, .018, .42, 10);
      add(m.walnut, leg, [x + dx, .21, z + dz], [dz * .30, 0, -dx * .30]);
    }
    oval(m.upholstery, [x, .40, z], [[0, 0], [.93, 0], [1, .035], [.97, .093], [.80, .11], [0, .117]], .345, .31);
    const shell = new THREE.LatheGeometry([
      [.295, .42], [.322, .415], [.352, .67], [.357, .79], [.349, .812], [.329, .81], [.321, .78], [.295, .42],
    ].map(([r, y]) => new THREE.Vector2(r, y)), 32, -1.80, 3.60);
    add(m.walnut, shell, [x, 0, z], [0, angle, 0]);
    // A linen napkin, a folded return and a brushed-metal pair of chopsticks per setting.
    box(m.linen, [x - .20, .852, cz + side * .41], [.117, .014, .21], .005, [0, .08 * side, 0]);
    box(m.linen, [x - .20, .863, cz + side * .38], [.117, .009, .14], .004, [0, .08 * side, 0]);
    for (const dx of [.19, .207]) {
      cylinder(m.bronze, [x + dx, .859, cz + side * .43], .003, .005, .245, 8, [Math.PI / 2, 0, 0]);
    }
    add(m.ceramic, turned([[.041, 0], [.046, .009], [.055, .082], [.053, .087], [.048, .085], [.040, .012], [0, .012]], 24),
      [x + .195, .846, cz + side * .21]);
    oval(m.ceramic, [x, .848, cz + side * .45], [[0, 0], [.74, 0], [1, .022], [.99, .030], [.72, .009], [0, .009]], .142, .142);
  }

  // A low ikebana arrangement leaves the conversation sightline clear.
  add(m.ceramic, turned([[0, 0], [.14, 0], [.20, .055], [.19, .11], [.10, .145], [.065, .20], [.051, .198], [.052, .13]]), [cx, .845, cz]);
  for (let i = 0;i < 4;i++) {
    const a = i * 2.4;
    const stem = new THREE.QuadraticBezierCurve3(new THREE.Vector3(cx, 1.01, cz),
      new THREE.Vector3(cx, 1.27, cz), new THREE.Vector3(cx + .32 * Math.cos(a), 1.36 + i * .043, cz + .24 * Math.sin(a)));
    add(m.bronze, new THREE.TubeGeometry(stem, 10, .004, 5, false), [0, 0, 0]);
    for (let j = 0;j < 6;j++) {
      const p = stem.getPoint(.35 + j * .12);
      const leaf = new THREE.SphereGeometry(1, 8, 6).scale(.043, .009, .020);
      add(m.foliage, leaf, [p.x + .025 * Math.cos(a + j * Math.PI), p.y, p.z], [0, a + j * Math.PI, .5]);
    }
  }

  // Cantilever the ceiling from the bookcase wall. The staggered ends describe
  // a shallow wave over the table and leave the glazing open along both edges.
  const ceiling = 3.97;
  const rear = 5.94;
  for (let i = 0;i < 28;i++) {
    const t = i / 27;
    const front = .65 + .55 * Math.cos(t * Math.PI * 2 + .4) + .22 * t;
    const x = cx + (t - .5) * 5.4;
    box(m.walnut, [x, ceiling, (front + rear) / 2], [.105, .18, rear - front], 0, [0, 0, 0], [.35, 3]);
    if (i % 5 === 2) box(m.amber, [x, ceiling - .093, (rear + front) / 2], [.018, .008, rear - front - .29]);
  }
  box(m.bronze, [cx, ceiling + .10, 3.46], [5.56, .10, .14]);
  box(m.bronze, [cx, ceiling - .12, cz], [3.28, .07, .13]);
  for (const [dx, y, r, h] of [[-1.22, 2.36, .47, .37], [0, 2.69, .57, .29], [1.20, 2.32, .36, .46]]) {
    const x = cx + dx;
    const cordTop = ceiling - .15, cordEnd = y + h + .04;
    cylinder(m.bronze, [x, (cordTop + cordEnd) / 2, cz], .009, .009, cordTop - cordEnd, 8);
    // A stack of turned alabaster shades with bronze collars and a low central diffuser.
    cylinder(m.bronze, [x, y + h * .64, cz], .026, .026, h * .79, 14);
    for (let j = 0; j < 3; j++) {
      const level = y + (.36 - j * .59) * h;
      const span = r * [ .63, 1, .75 ][j];
      const lens = turned([[.035, .069], [.38, .063], [.82, .025], [1, -.026], [.996, -.048], [.77, -.061], [.30, -.036], [.035, -.018]]);
      add(m.opal, lens.scale(span, .82, span), [x, level, cz]);
      cylinder(m.bronze, [x, level + .061, cz], span * .25, span * .32, .024, 32);
    }
    cylinder(m.opal, [x, y, cz], .045, .075, h * 1.61, 28);
  }
}
