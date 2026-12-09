import * as THREE from "three";

/** One arching grass clump, reused everywhere: thin three-piece blades that bend with the sea wind. */
function marramClump(random: () => number) {
  const vertices: number[] = [], colors: number[] = [];
  const push = (p: number[], color: number[]) => { vertices.push(...p); colors.push(...color); };
  const base = [.050, .072, .038], mid = [.165, .215, .100], straw = [.36, .34, .19];
  for (let i = 0; i < 30; i++) {
    const a = random() * Math.PI * 2, r = Math.sqrt(random()) * .34;
    const x = r * Math.cos(a), z = r * Math.sin(a), h = .40 + .60 * random();
    const bend = .10 + .22 * random();
    const dx = Math.cos(a) * bend + .12, dz = Math.sin(a) * bend, w = .007 + .008 * random();
    // Blade faces turn freely, so no clump shows a flat fan from any side.
    const t = random() * Math.PI, wx = Math.cos(t) * w, wz = Math.sin(t) * w;
    const l = [x - wx, 0, z - wz], b = [x + wx, 0, z + wz];
    const m = [x + dx * .34 - wx, h * .62, z + dz * .34 - wz], n = [x + dx * .34 + wx, h * .62, z + dz * .34 + wz];
    const tip = [x + dx, h * (1 - bend * .5), z + dz];
    push(l, base); push(m, mid); push(b, base); push(b, base); push(m, mid); push(n, mid);
    push(m, mid); push(tip, straw); push(n, mid);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  g.computeVertexNormals();
  return g;
}

export function plantDunes(scene: THREE.Scene, height: (x: number, z: number) => number, pathX: (z: number) => number, shoreLine: (x: number) => number, indoors: (x: number, z: number) => boolean = () => false) {
  let seed = 23987;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const matrices: THREE.Matrix4[] = [];
  const object = new THREE.Object3D();
  const sow = (x0: number, x1: number, z0: number, z1: number, step: number, size: number) => {
    for (let z = z0; z < z1; z += step) for (let x = x0; x < x1; x += step) {
      const px = x + random() * step, pz = z + random() * step;
      if (indoors(px, pz)) continue;
      const y = height(px, pz);
      if (y < -.10 || pz - shoreLine(px) < (px > -13 ? 2.5 : 1.9) || (pz < 13 && pz > -7.4 && Math.abs(px - pathX(pz)) < 1.05)) continue;
      // Drifts: thick on the shoulders, thinning to single tufts toward the bare sand.
      const patch = .50 + .27 * Math.sin(px * .53 + pz * .31) + .21 * Math.cos(pz * .88 - px * .37);
      const shore = THREE.MathUtils.smoothstep(y, -.10, .55);
      if (random() > (.18 + .74 * patch) * (.28 + .72 * shore)) continue;
      const tall = size * (.24 + .20 * patch + .16 * random()) * (.62 + .38 * shore);
      object.position.set(px, y - .05, pz);
      object.scale.set(tall * (1.1 + random() * .7), tall, tall * (1.1 + random() * .7));
      object.rotation.set((random() - .5) * .24, random() * Math.PI * 2, (random() - .5) * .24);
      object.updateMatrix();
      matrices.push(object.matrix.clone());
    }
  };
  // The western slope is what the lounge looks down on; everything else is far or hidden.
  sow(-46, -6, -10, 13, .50, 1.25);
  sow(-78, -46, -6, 30, 2.2, 1.9);
  sow(-6, 78, -6, 40, 2.2, 1.9);
  const grass = new THREE.InstancedMesh(marramClump(random),
    new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: .94, envMapIntensity: .16 }), matrices.length);
  matrices.forEach((m, i) => grass.setMatrixAt(i, m));
  grass.receiveShadow = true;
  grass.computeBoundingSphere();
  grass.name = "Wave Zone dune grass";
  scene.add(grass);
}
