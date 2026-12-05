import * as THREE from 'three';
import type { LuxurySuiteContext } from './luxurySuite';

type Drawing = Pick<LuxurySuiteContext, 'add' | 'box'>;

/** Compressed linen folds hang at the edges of the glass. The central LED bay stays clear. */
export function buildWindowDrapes({ add, box }: Drawing, linen: THREE.Material, rail: THREE.Material) {
  const height = 6.25;
  for (const [x, z, yaw, width] of [
    [-9.4, -5.73, 0, 1.0], [9.45, -5.73, 0, .91],
    [-9.76, 5.30, Math.PI / 2, 1.12], [-9.76, -1.92, Math.PI / 2, .75],
  ]) {
    const curtain = new THREE.PlaneGeometry(width, height, 72, 18);
    const positions = curtain.attributes.position;
    for (let i = 0; i < positions.count; i++) {
      const u = curtain.attributes.uv.getX(i), v = curtain.attributes.uv.getY(i);
      const phase = u * Math.PI * 14 + .31 * Math.sin(v * 4 + 2 * u);
      const fold = Math.sin(phase) + .22 * Math.sin(phase * 2 + .5);
      positions.setXYZ(i, positions.getX(i) * (1 + .14 * (1 - v)),
        positions.getY(i) + .031 * Math.cos(phase) * (1 - v) ** 5,
        (.083 + .04 * (1 - v)) * fold + .027 * Math.sin(v * 8 + u));
    }
    curtain.computeVertexNormals();
    add(linen, curtain, [x, height / 2 + .065, z], [0, yaw, 0], [2, 12]);
    box(rail, [x, height + .10, z], [width + .18, .055, .10], 0, [0, yaw, 0]);
  }
}

/** Deep arched reveals against the walnut backing above the gallery. */
export function buildGalleryArcade({ add, box }: Drawing, stone: THREE.Material, timber: THREE.Material) {
  const base = 6.58, spring = 2.62, radius = 1.38, bay = 3.30;
  for (let i = 0; i < 6; i++) {
    const x = (i - 2.5) * bay;
    box(timber, [x, base + 2.28, 5.87], [bay - .026, 4.55, .10], 0, [0, 0, 0], [1.25, 2.4]);
    const face = new THREE.Shape();
    face.moveTo(-bay / 2, 0);
    face.lineTo(-radius, 0);
    face.lineTo(-radius, spring);
    face.absarc(0, spring, radius, Math.PI, 0, true);
    face.lineTo(radius, 0);
    face.lineTo(bay / 2, 0);
    face.lineTo(bay / 2, 4.53);
    face.lineTo(-bay / 2, 4.53);
    face.closePath();
    const arch = new THREE.ExtrudeGeometry(face, {
      depth: .18, bevelEnabled: true, bevelThickness: .012, bevelSize: .012, bevelSegments: 2, curveSegments: 28,
    });
    const uv = arch.attributes.uv;
    for (let j = 0; j < uv.count; j++) uv.setXY(j, uv.getX(j) * .44 + i * .37, uv.getY(j) * .46);
    add(stone, arch, [x, base, 5.77], [0, Math.PI, 0]);
    for (let rib = -6; rib <= 6; rib++) {
      const dx = rib * .20;
      const h = spring + Math.sqrt(radius ** 2 - dx ** 2) - .05;
      box(timber, [x + dx, base + h / 2, 5.78], [.043, h, .09], 0, [0, 0, 0], [.2, 2]);
    }
  }
}
