import { type Frustum, Sphere, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, PlaneGeometry, Vector3 } from "three";
import { MeshBasicNodeMaterial } from "three/webgpu";
import { attribute, float, max, min, smoothstep, uv } from "three/tsl";
import { FLOOR } from "./market";

// The Blender kit contains one prototype per finish. Keep the desk coordinates
// in sync with build_exchange_atrium.py, including the intercom's 12° toe-in.
const rad = Math.PI / 180;
function placement(angle: number, radius: number, y: number, scale = 1, turn = angle) {
  return new Matrix4().makeRotationY(turn).scale(new Vector3(scale, scale, scale))
    .setPosition(radius * Math.sin(angle), y, radius * Math.cos(angle));
}

export function installJoinery(kit: Group, parent: Group, mobile: boolean) {
  const lamps: Matrix4[] = [];
  for (let i = 0; i < 12; i++) {
    const angle = i * Math.PI / 6;
    lamps.push(placement(angle, 22.12, 19.15));
    // Outside of the elevator and stair wells, above the promenade.
    if (!mobile) for (const level of FLOOR.levels) lamps.push(placement(angle, 24.86, level - .47, .68));
  }
  const desks = FLOOR.seats.map(({ r, t }) => ({
    mouse: placement(t * rad - .33 / r, r + .47, .781, 1, t * rad),
    keyboard: placement(t * rad, r + .45, .7955),
    intercom: placement(t * rad + .5 / r, r + .45, .825, 1, (t + 12) * rad),
  }));
  const batches: InstancedMesh[] = [];
  const detail: { mesh: InstancedMesh; key: keyof typeof desks[number] }[] = [];
  kit.traverse(part => {
    if (!(part instanceof Mesh) || !(part.material instanceof MeshStandardMaterial)) return;
    const key = part.name.startsWith("Keyboard") ? "keyboard" : part.name.startsWith("Intercom") ? "intercom"
      : part.name.startsWith("Mouse") ? "mouse" : null;
    const transforms = part.name.startsWith("Pendant") ? lamps : [new Matrix4()];
    const mesh = new InstancedMesh(part.geometry, part.material, key ? desks.length : transforms.length);
    mesh.name = part.name;
    mesh.receiveShadow = !mobile;
    mesh.castShadow = !mobile && !key;
    if (key) {
      mesh.count = 0;
      mesh.frustumCulled = false;
      detail.push({ mesh, key });
    } else {
      transforms.forEach((matrix, index) => mesh.setMatrixAt(index, matrix));
    }
    parent.add(mesh);
    batches.push(mesh);
  });

  // The chairs are instanced props, absent from the floor's baked contact
  // detail. Approximate diffuse occlusion around the seat and central hub.
  const pad = new PlaneGeometry(1.24, 1.24).rotateX(-Math.PI / 2);
  const shade = new MeshBasicNodeMaterial({ color: 0x030507, transparent: true, depthWrite: false });
  const radius = uv().sub(.5).length();
  shade.opacityNode = float(.43).mul(float(1).sub(smoothstep(.03, .5, radius)))
    .add(float(.32).mul(float(1).sub(smoothstep(0, .16, radius))));
  const contacts = new InstancedMesh(pad, shade, desks.length);
  FLOOR.seats.forEach(({ r, t }, i) => contacts.setMatrixAt(i, placement(t * rad, r + 1.18, .014)));
  parent.add(contacts);
  batches.push(contacts);

  // The four small contact patches sit just above their receiving surfaces.
  // They stay attached to the original workstation even when the close-up
  // geometry is culled. Evaluate a rounded rectangle in metres for each.
  const plane = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const ink = new MeshBasicNodeMaterial({ color: 0x130e0b, transparent: true, depthWrite: false });
  const profile = attribute<"vec4">("contactProfile", "vec4");
  const extent = profile.xy.add(profile.w.mul(2));
  const q = uv().sub(.5).abs().mul(extent).sub(profile.xy.mul(.5)).add(profile.z);
  const sdf = q.max(0).length().add(min(max(q.x, q.y), 0)).sub(profile.z);
  const edge = sdf.div(profile.w);
  ink.opacityNode = float(1).sub(smoothstep(-.19, .32, edge)).mul(.48)
    .add(float(1).sub(smoothstep(-.1, 1, edge)).mul(.34));
  const imprints = new InstancedMesh(plane, ink, desks.length * 4);
  const profiles = new InstancedBufferAttribute(new Float32Array(imprints.count * 4), 4);
  plane.setAttribute("contactProfile", profiles);
  imprints.name = "Workstation contacts";
  let index = 0;
  function imprint(matrix: Matrix4, y: number, width: number, depth: number, corner: number, fade: number) {
    const m = matrix.clone().scale(new Vector3(width + 2 * fade, 1, depth + 2 * fade));
    m.elements[13] = y;
    profiles.setXYZW(index, width, depth, corner, fade);
    imprints.setMatrixAt(index++, m);
  }
  FLOOR.seats.forEach(({ r, t }, i) => {
    const desk = desks[i];
    imprint(placement(t * rad - .08 / r, r + .48, 0, 1, t * rad), .7707, .76, .34, .005, .018);
    imprint(desk.intercom, .7709, .204, .183, .012, .051);
    imprint(desk.mouse, .7756, .065, .106, .029, .021);
    imprint(desk.keyboard, .7756, .441, .143, .007, .024);
  });
  parent.add(imprints);
  batches.push(imprints);

  // The engraved legends and curled phone cords are visible only nearby.
  // Keep buffers unchanged while walking within the same cluster of desks.
  const slots: typeof desks = [];
  const area = new Sphere(new Vector3(), .72);
  const range = mobile ? 4 : 7;
  return {
    update(eye: Vector3, frustum: Frustum) {
      let count = 0, changed = false;
      for (const desk of desks) {
        area.center.setFromMatrixPosition(desk.keyboard);
        if (area.center.distanceToSquared(eye) > range * range || !frustum.intersectsSphere(area)) continue;
        if (slots[count] !== desk) {
          slots[count] = desk;
          for (const { mesh, key } of detail) mesh.setMatrixAt(count, desk[key]);
          changed = true;
        }
        count++;
      }
      for (const { mesh } of detail) {
        mesh.count = count;
        if (changed) mesh.instanceMatrix.needsUpdate = true;
      }
    },
    dispose() {
      plane.dispose();
      ink.dispose();
      pad.dispose();
      shade.dispose();
      for (const mesh of batches) {
        parent.remove(mesh);
        mesh.dispose(); // geometry and finishes are owned by the GLB
      }
    },
  };
}
