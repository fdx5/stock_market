import { Color, DataTexture, LinearFilter, LinearMipmapLinearFilter, type Frustum, Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Vector3, type Object3D, type Texture } from "three";
import { FLOOR } from "./market";

const rad = Math.PI / 180;

function at(a: number, r = 0, height = 0, facing = a) {
  return new Matrix4().makeRotationY(facing).setPosition(r * Math.sin(a), height, r * Math.cos(a));
}

// Blender lays out each blade from root to tip with the midrib at u=.5.
// Share a mipmapped linear pigment map across the three green finishes.
function leafPigment() {
  const w = 256, h = 512;
  const data = new Uint8Array(w*h*4);
  for (let y = 0; y < h; y++) {
    const v = (y+.5)/h;
    for (let x = 0; x < w; x++) {
      const u = (x+.5)*2/w-1;
      const d = Math.abs(u);
      const rib = Math.exp(-d*(34+62*v));
      const arc = v*27 - d*(2.9-1.2*d) + .32*Math.sin(v*17+u) + .2*u;
      const wave = Math.cos(arc*Math.PI*2);
      const veins = Math.pow(.5+.5*wave, 11)*(.65+.35*Math.sin(arc*3.5));
      const fringe = Math.pow(d, 7);
      const light = .53 + .18*v + .052*wave + .18*veins + .045*Math.sin(arc*19) + .15*fringe;
      const i = (y*w+x)*4;
      data[i] = Math.min(255, 202*light+124*rib+48*fringe);
      data[i+1] = Math.min(255, 233*light+95*rib);
      data[i+2] = Math.min(255, 192*light+30*rib);
      data[i+3] = 255;
    }
  }
  const map = new DataTexture(data,w,h);
  map.generateMipmaps = true;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.needsUpdate = true;
  return map;
}

function placements() {
  const rail: Matrix4[] = [];
  FLOOR.levels.forEach((y, i) => {
    for (let t = 0; t < 360; t += 5) {
      if (FLOOR.openings.some(gap => gap.level === i + 1 && t > gap.a0 - .3 && t < gap.a1 + .3)) continue;
      rail.push(at(t * rad, FLOOR.radii.gallery + .04, y));
    }
  });
  const panels = FLOOR.screens.filter(s => s.kind === "desk" || s.kind === "counter").map(s =>
    new Matrix4().makeRotationY(s.yaw * rad).multiply(new Matrix4().makeRotationX((s.tilt ?? 0) * rad))
      .scale(new Vector3(s.w / .53, s.h / .30, 1)).setPosition(s.x, s.y, s.z));
  // Keep the telephone, mouse pad and central aisle clear. The local
  // origin is on the edge of the free work area, forward of the cups.
  const kits: Matrix4[][] = [[], [], [], []];
  FLOOR.seats.forEach(({ t, r }, i) => {
    const choice = Math.floor(((i * .618033989 + .16) % 1) * kits.length);
    const side = .657 + .025 * Math.sin(i * 23);
    const a = t * rad - Math.atan2(side, r + .33);
    kits[choice].push(at(a, Math.hypot(r + .33, side), .771, t * rad + .14 * Math.sin(i * 7)));
  });
  const banks = FLOOR.aisles.map(t => at(t * rad));
  return {
    Ledger: kits[0], Headset: kits[1], Succulent: kits[2],
    Chair: FLOOR.seats.map(({ r, t }, i) => at(t * rad, r + 1.18 + .065 * Math.sin(i * 7), .013, t * rad + .22 * Math.sin(i * 17))),
    Drawer: FLOOR.seats.map(({ r, t }) => at(t * rad + .42 / r, r + .25, 0, t * rad)),
    Vault: FLOOR.columnAngles.map(t => at(t * rad)),
    Lounge: FLOOR.lounges.map(({ t }) => at(t * rad, 0, .15)),
    Settee: FLOOR.sofas.map(({ t, y }) => at(t * rad, 0, y)),
    Drum: Array.from({ length: 12 }, (_, i) => at(i * Math.PI / 6)),
    Roof: Array.from({ length: 48 }, (_, i) => at(i * Math.PI / 24)),
    Foliage: FLOOR.lounges.map(({t}) => at(t * rad)),
    Casement: [new Matrix4()],
    Panel: panels,
    Stitch: FLOOR.seats.map(({r, t}) => at(t * rad - .08 / r, r + .48, .775, t * rad)),
    Hub: FLOOR.seats.map(({r, t}) => at(t * rad, r)),
    Stair: [new Matrix4()], Rail: rail,
    Bank0: banks, Bank1: banks, Bank2: banks,
  };
}

type Placement = keyof ReturnType<typeof placements>;
const chairFinish = /^(Satin titanium aluminium|Anodized obsidian metal|Espresso saddle leather|Carbon knit mesh)/i;
const sofaFinish = /^(Ivory linen weave|Camel throw cushion|Slate blue throw cushion|Espresso saddle leather|Smoked walnut trim)/i;

// The chairs were joined into eight prop sectors. Their four finishes have
// separate primitives. Sofa upholstery shares primitives with the lounge rug,
// desk blotters and trim. Keep these triangles and the original walnut frames.
function replaceSeats(model: Object3D) {
  const center = new Vector3(), v = new Vector3();
  let chairParts = 0, sofaFaces = 0, supports = 0;
  model.updateMatrixWorld(true);
  model.traverse(obj => {
    if (!(obj instanceof Mesh) || !(obj.material instanceof MeshStandardMaterial)) return;
    const name = obj.material.name;
    let group = obj.parent;
    while (group && !/^(Props_?\d+|fixtures)$/i.test(group.name)) group = group.parent;
    if (!group) return;
    if (group.name !== "fixtures") {
      if (chairFinish.test(name)) {
        obj.visible = false;
        chairParts++;
      }
      return;
    }
    // Six long hangers at radius 3.35 ran through the lower video wall.
    // Shift both ends into the housing, leaving the crown hardware intact.
    if (/^Satin titanium aluminium/i.test(name)) {
      const position = obj.geometry.getAttribute("position");
      const inverse = obj.matrixWorld.clone().invert();
      for (let i = 0; i < position.count; i++) {
        v.fromBufferAttribute(position, i).applyMatrix4(obj.matrixWorld);
        if (Math.min(Math.abs(v.y - 3.8), Math.abs(v.y - 19)) > .004) continue;
        const t = Math.round((Math.atan2(v.x, v.z) / rad - 30) / 60) * 60 + 30;
        const dx = Math.sin(t * rad), dz = Math.cos(t * rad);
        if (Math.hypot(v.x - 3.35*dx, v.z - 3.35*dz) > .023) continue;
        v.x -= .56 * dx;
        v.z -= .56 * dz;
        v.applyMatrix4(inverse);
        position.setXYZ(i, v.x, v.y, v.z);
        supports++;
      }
      if (supports) position.needsUpdate = true;
      return;
    }
    if (!sofaFinish.test(name)) return;
    const geo = obj.geometry;
    const indices = geo.index;
    if (!indices) return;
    const position = geo.getAttribute("position");
    const keep: number[] = [];
    for (let i = 0; i < indices.count; i += 3) {
      const a = indices.getX(i), b = indices.getX(i+1), c = indices.getX(i+2);
      center.fromBufferAttribute(position, a).add(v.fromBufferAttribute(position, b))
        .add(v.fromBufferAttribute(position, c)).multiplyScalar(1/3).applyMatrix4(obj.matrixWorld);
      const r = Math.hypot(center.x, center.z);
      const angle = Math.atan2(center.x, center.z) / rad;
      const inside = (t: number, width: number) => Math.abs((angle - t + 540) % 360 - 180) <= width;
      const lounge = r > 18.96 && r < 19.98 && center.y > .21 && center.y < 1.21
        && FLOOR.lounges.some(s => inside(s.t, 7.6));
      const sofa = r > 25 && FLOOR.sofas.some(s => Math.abs(s.r-r) < .64 &&
        center.y > s.y+.06 && center.y < s.y+1.06 && inside(s.t,s.span/2+.12));
      if (lounge || sofa) sofaFaces++;
      else keep.push(a,b,c);
    }
    if (!keep.length) obj.visible = false;
    else if (keep.length !== indices.count) geo.setIndex(keep);
  });
  return { chairParts, sofaFaces, supports };
}

const finishes: Record<string, string> = {
  Satin: "Champagne brushed brass", Gunmetal: "Dark architectural bronze",
  Nickel: "Satin titanium aluminium", Wool: "Charcoal acoustic carpet", Timber: "American walnut", Limestone: "Architectural warm travertine",
  Boucle: "Ivory linen weave", Velvet: "Slate acoustic fabric", Saddle: "Espresso saddle leather",
};

export function installInterior(kit: Group, model: Group, mobile: boolean) {
  const instances = placements();
  const prototypes: { part: Mesh; material: MeshStandardMaterial; type: Placement }[] = [];
  const sources = new Map<string, MeshStandardMaterial>();
  model.traverse(obj => {
    if (obj instanceof Mesh && obj.material instanceof MeshStandardMaterial && obj.material.lightMap) {
      sources.set(obj.material.name, obj.material);
    }
  });
  const distant = new Map<string, Mesh>();
  kit.traverse(part => {
    if (!(part instanceof Mesh) || !(part.material instanceof MeshStandardMaterial)) return;
    if (part.name.startsWith("Distant_")) {
      distant.set(part.name.slice("Distant_".length), part);
      return;
    }
    const type = part.name.split("_")[0] as Placement;
    if (Object.prototype.hasOwnProperty.call(instances, type)) prototypes.push({part, material: part.material, type});
  });
  // Leave the original GLB intact if a partial or incompatible kit was served.
  if (Object.keys(instances).some(key => !prototypes.some(p => p.type === key))) return;

  const group = new Group();
  group.name = "Interior";
  const pigment = leafPigment();
  const leaves = new Set<MeshStandardMaterial>();
  const maps = new Map<Texture, Texture>();
  const batches: InstancedMesh[] = [];
  const cull: ((frustum?: Frustum, eye?: Vector3) => void)[] = [];
  const prepared = new Set<MeshStandardMaterial>();
  // The source uses quantized UVs. Our prototypes already carry metre-based
  // UVs. Share the decoded bitmap, but remove the original scale and offset.
  const unscaled = (texture: Texture | null) => {
    if (!texture) return null;
    let map = maps.get(texture);
    if (!map) {
      map = texture.clone();
      map.channel = 0;
      map.repeat.set(1, 1);
      map.offset.set(0, 0);
      map.updateMatrix();
      maps.set(texture, map);
    }
    return map;
  };
  for (const { part, material, type } of prototypes) {
    if (type === "Foliage" && !leaves.has(material)) {
      leaves.add(material);
      material.map = material.emissiveMap = pigment;
      material.emissive.copy(material.color);
      material.color.multiplyScalar(1.95);
      material.roughness = .36;
    }
    const source = sources.get(finishes[material.name]);
    if (material.metalness > .65) material.envMapIntensity = 1.45;
    if (material.name === "Saddle") {
      material.roughness = .38;
      material.envMapIntensity = .82;
    }
    if (source && !prepared.has(material)) {
      prepared.add(material);
      material.normalMap = unscaled(source.normalMap);
      material.normalScale.copy(source.normalScale);
      if (material.name === "Timber" || material.name === "Limestone") {
        material.map = unscaled(source.map);
        material.color.set(material.name === "Timber" ? "#ffe5ca" : "#fff7ef");
      }
      if (source.map && ["Saddle", "Boucle", "Wool", "Velvet"].includes(material.name)) {
        material.map = unscaled(source.map);
        // Compensate for the dark albedo of the leather and carpet scans.
        if (material.name === "Saddle") material.color.setRGB(4.7, 3.3, 2.38);
        else material.color.multiplyScalar(material.name === "Wool" ? 8.6 : 1.43);
      }
      material.roughnessMap = unscaled(source.roughnessMap);
      if (material.roughnessMap) material.roughness = material.name === "Saddle" ? .98 : material.name === "Nickel" ? .6 : .94;
      if (material.metalness > .65) {
        const brushed = material.name === "Satin";
        material.normalScale.multiplyScalar(brushed ? .85 : .55);
        if (material.roughnessMap) material.roughness = brushed ? .69 : material.name === "Gunmetal" ? .92 : .56;
      }
      if (material.name === "Saddle" || material.name === "Boucle" || material.name === "Velvet") {
        material.normalScale.multiplyScalar(material.name === "Saddle" ? 1.35 : 1.12);
      }
    }
    const poses = instances[type];
    const leather = type === "Chair" && material.name === "Saddle";
    const shades = leather ? poses.map((_, i) =>
      new Color().setScalar(.72 + .26 * Math.sin(i*13.74))) : undefined;
    const makeBatch = (mesh: Mesh) => {
      const batch = new InstancedMesh(mesh.geometry, material, poses.length);
      batch.name = mesh.name;
      batch.receiveShadow = !mobile;
      batch.castShadow = !mobile && type !== "Stitch" && material.name !== "Alabaster";
      const active: number[] = [];
      let count = 0, changed = false;
      const place = (index: number) => {
        const slot = count++;
        if (active[slot] === index) return;
        active[slot] = index;
        batch.setMatrixAt(slot, poses[index]);
        if (shades) batch.setColorAt(slot, shades[index]);
        changed = true;
      };
      const flush = () => {
        batch.count = count;
        if (changed) {
          batch.instanceMatrix.needsUpdate = true;
          if (batch.instanceColor) batch.instanceColor.needsUpdate = true;
        }
        count = 0;
        changed = false;
      };
      poses.forEach((_, i) => place(i));
      flush();
      batch.computeBoundingSphere();
      // Use all original casters for the first static sun pass.
      if (mesh !== part) batch.count = 0;
      group.add(batch);
      batches.push(batch);
      return { place, flush };
    };
    const near = makeBatch(part);
    if (poses.length <= 1) continue;
    const simplified = distant.get(part.name);
    const far = simplified ? makeBatch(simplified) : undefined;
    const bounds = part.geometry.boundingSphere!;
    const spheres = poses.map(pose => bounds.clone().applyMatrix4(pose));
    const isFar = new Uint8Array(poses.length);
    const cutoff = type === "Chair" ? 12 : 16;
    cull.push((frustum, eye) => {
      for (let i = 0; i < poses.length; i++) {
        if (frustum && !frustum.intersectsSphere(spheres[i])) continue;
        // Individual threads are narrower than a pixel beyond the desk row.
        if (type === "Stitch" && eye && eye.distanceToSquared(spheres[i].center) > 25) continue;
        if (far && eye) {
          // A two-metre transition band avoids rapid switches at the threshold.
          const threshold = cutoff + (isFar[i] ? -1 : 1);
          isFar[i] = Number(eye.distanceToSquared(spheres[i].center) > threshold * threshold);
          if (isFar[i]) { far.place(i); continue; }
        }
        near.place(i);
      }
      near.flush();
      far?.flush();
    });
  }
  const stats = replaceSeats(model);
  return {
    group,
    stats: { ...stats, batches: batches.length, finishes: maps.size },
    light(night: number, golden: number) {
      // Approximate the diffuse light transmitted by backlit foliage.
      for (const leaf of leaves) leaf.emissiveIntensity = .31 - .30*night - .16*golden;
    },
    update(frustum?: Frustum, eye?: Vector3) {
      for (const compact of cull) compact(frustum, eye);
    },
    dispose() {
      group.removeFromParent();
      for (const batch of batches) batch.dispose();
      pigment.dispose();
      for (const map of maps.values()) map.dispose();
    },
  };
}
