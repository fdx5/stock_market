import * as THREE from 'three';
import type { LuxurySuiteContext } from './luxurySuite';
import { floorScale } from './roomDimensions';

const planters = [
  { x: -6.9, z: -.92, scale: 1.08 }, { x: 8.40, z: 4.74, scale: .88 },
];
export const planterBounds = planters.map(({ x, z, scale }): [number, number, number, number] => {
  const radius = .46 * scale;
  return [(x - radius) * floorScale, (x + radius) * floorScale, (z - radius) * floorScale, (z + radius) * floorScale];
});

export function plantLounge(
  { add, cylinder, groundShadow }: Pick<LuxurySuiteContext, 'add' | 'cylinder' | 'groundShadow'>,
  leaf: THREE.Material, stem: THREE.Material, ceramic: THREE.Material, soil: THREE.Material,
) {
  for (const { x, z, scale } of planters) {
    const vessel = [[.28, 0], [.34, .04], [.41, .24], [.45, .60], [.43, .71], [.40, .72], [.38, .64]]
      .map(([r, y]) => new THREE.Vector2(r * scale, y * scale));
    add(ceramic, new THREE.LatheGeometry(vessel, 52), [x, 0, z]);
    cylinder(soil, [x, .655 * scale, z], .396 * scale, .39 * scale, .02, 40);
    groundShadow(x, z, 1.25 * scale, 1.25 * scale);
    for (let i = 0; i < 14; i++) {
      const a = i * 2.40 + x, dx = Math.sin(a), dz = Math.cos(a);
      const h = (1.22 + .64 * (.5 + .5 * Math.sin(i * 5.24))) * scale;
      const reach = (.15 + .37 * (.5 + .5 * Math.cos(i * 3.2))) * scale;
      const rib = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(x + .12 * dx, .64 * scale, z + .12 * dz),
        new THREE.Vector3(x + .17 * dx, h * .86, z + .17 * dz),
        new THREE.Vector3(x + reach * dx, h, z + reach * dz),
      );
      add(stem, new THREE.TubeGeometry(rib, 8, .012 * scale, 6, false), [0, 0, 0]);
      const length = (.74 + .45 * (.5 + .5 * Math.cos(i * 2.18))) * scale;
      const blade = new THREE.PlaneGeometry(1, 1, 8, 16);
      const uv = blade.attributes.uv, position = blade.attributes.position;
      for (let j = 0; j < position.count; j++) {
        const u = uv.getX(j) - .5, v = uv.getY(j);
        position.setXYZ(j, u * length * .49,
          length * (.91 * v - .43 * v * v),
          length * (.29 * v + .45 * v * v + Math.abs(u) * .20 * Math.sin(v * Math.PI)));
      }
      blade.computeVertexNormals();
      add(leaf, blade, [rib.v2.x, h, rib.v2.z], [0, a, 0]);
    }
  }
}
