import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import * as THREE from "three";
import { cdn } from "../../staticCdn";
import { GitTextureLoader } from "./GitTextureLoader";
import { buildBeacon } from "./lighthouse";
import { coastalStone, firCrown, firNeedles, granite, ridgeProfile, type RockMaps } from "./shoreMaterials";

// Finish textures come from the CDN (WAVE_STATIC_PIN), like the rest of Wave Zone.
const canopyUrl = cdn("/3d/wave-zone/finishes/headland-canopy.webp");

/**
 * Forested headland closing the bay on the left: a long dark ridge that runs down into the
 * sea, a ragged tree line against the sky, and a broken surf line along its foot.
 * Built in world space (it is far away, so it sits outside the scaled coast frame).
 */
export function buildHeadland(scene: THREE.Scene, waterY: number, clock: { value: number },
  rock: RockMaps, mood: THREE.Vector2, field: THREE.Texture, manager?: THREE.LoadingManager) {
  const segX = 220, segZ = 90;
  const geometry = new THREE.PlaneGeometry(1, 1, segX, segZ);
  geometry.rotateX(-Math.PI / 2);
  const pos = geometry.attributes.position as THREE.BufferAttribute;

  const hash = (x: number, z: number) => {
    const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const noise = (x: number, z: number) => {
    const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
    const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
    const a = hash(ix, iz), b = hash(ix + 1, iz), c = hash(ix, iz + 1), d = hash(ix + 1, iz + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  const fbm = (x: number, z: number) => {
    let sum = 0, amp = .5, f = 1;
    for (let i = 0; i < 5; i++) { sum += amp * noise(x * f, z * f); f *= 2.03; amp *= .5; }
    return sum;
  };

  // Footprint: the ridge runs from far left-back toward a point in the bay on the right.
  const x0 = -640, x1 = -70, z0 = -620, z1 = -150;
  const inlandEnd = -860;
  const spine = (x: number) => z0 + (z1-z0)*(.30 + .42*Math.max(0,(x-x0)/(x1-x0)))
    + 65*THREE.MathUtils.smoothstep(x0-x,0,210) + 9*Math.sin((x+206)*.037);
  function ridgeHeight(x: number, z: number) {
    const u = (x - x0) / (x1 - x0);
    // Ridge spine: a diagonal line; height falls off across it and toward the seaward tip.
    const along = Math.max(0,u);                       // 0 = inland end, 1 = tip in the bay
    const spineZ = spine(x);
    const across = Math.abs(z - spineZ) / (150 - 70 * along);
    const shoulder = Math.max(0, 1 - across * across);
    const ridge = 118 * Math.pow(1 - along, .55) * (.55 + .45 * fbm(x * .006, z * .006));
    // Carry the inland shoulder through a second saddle, then taper it
    // below the sea so there is no exposed mesh edge from the west windows.
    const slope = THREE.MathUtils.smoothstep(x+32*noise(x*.018,z*.023),inlandEnd+36,x0+68);
    let h = ridge * Math.pow(shoulder, .8) * slope;
    // Rounded tree canopy bumps along the surface, strongest near the skyline.
    h += (fbm(x * .09, z * .09) - .5) * 9 * Math.min(1, h / 12);
    // The margins dive steeply under the water: the foot meets the sea as a slope, never a
    // flat shelf lying on the surface.
    h -= 4 + 30 * Math.pow(1 - shoulder, 2) + 26 * Math.pow(along, 3);
    return waterY + h;
  }
  const { profile, sample } = ridgeProfile(waterY);
  for (let i = 0; i < pos.count; i++) {
    const x = inlandEnd + (x1 - inlandEnd) * (pos.getX(i) + .5);
    const z = z0 + (z1 - z0) * (pos.getZ(i) + .5);
    const y = ridgeHeight(x, z);
    pos.setXYZ(i, x, y, z);
    sample(x,y,z,true);
  }
  geometry.computeVertexNormals();

  const canopyMap = new GitTextureLoader(manager).load(canopyUrl);
  canopyMap.colorSpace = THREE.SRGBColorSpace;
  canopyMap.wrapS = canopyMap.wrapT = THREE.MirroredRepeatWrapping;
  const material = new THREE.ShaderMaterial({
    uniforms: { clock, canopyMap: { value: canopyMap }, waterY: { value: waterY }, mood: { value: mood } },
    vertexShader: `
      varying vec3 wp;
      varying vec3 nrm;
      void main(){
        wp = position;
        nrm = normal;
        gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      uniform float clock, waterY;
      uniform vec2 mood;
      uniform sampler2D canopyMap;
      varying vec3 wp;
      varying vec3 nrm;
      float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vnoise(vec2 p){
        vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        return mix(mix(h21(i), h21(i + vec2(1., 0.)), f.x), mix(h21(i + vec2(0., 1.)), h21(i + vec2(1., 1.)), f.x), f.y);
      }
      void main(){
        vec3 moon = normalize(vec3(.25, .42, -.87));
        float lit = max(dot(normalize(nrm), moon), 0.);
        float canopy = vnoise(wp.xz * .35) * .6 + vnoise(wp.xz * 1.3) * .4;
        // Near-black forest with a faint cool moon sheen on the slopes facing it
        vec3 col = vec3(.006, .012, .014) * (.6 + .8 * canopy) + vec3(.010, .020, .030) * lit;
        // Exposed stratified granite on the steep faces; cool treetops on the shallower slopes.
        float face = 1. - smoothstep(.64, .90, nrm.y);
        float bedding = .5 + .5 * sin(wp.y * .74 + wp.x * .063 + 2.5 * vnoise(wp.xz * .075));
        col = mix(col * vec3(1., 1.22, 1.1), vec3(.046, .058, .076) * (.44 + .37 * bedding + .5 * lit), face);
        vec2 forestUV = vec2(wp.x, wp.z + .56 * wp.y) / 81.;
        vec3 crown = texture2D(canopyMap, forestUV + .12 * vnoise(wp.xz * .016)).rgb;
        col = mix(crown * (.42 + .31 * lit) + vec3(.002, .004, .007), col, .16 + .47 * face);
        float above = wp.y - waterY;
        // Breaking water picks up the current sky colour.
        float flick = .55 + .45 * vnoise(vec2(wp.x * .05 - clock * .4, wp.z * .05 + clock * .3));
        float line = exp(-above * above / .81) * flick;
        float spray = exp(-max(0., above) / 2.6) * smoothstep(-.4, .4, above) * vnoise(wp.xz * .18 + clock * .2) * .45;
        col += mix(vec3(.19,.29,.42),vec3(.53,.31,.24),mood.y)*(line*.62+spray);
        // Distance haze toward the night sky
        float d = distance(cameraPosition, wp);
        col = mix(col, mix(vec3(.021,.052,.098),vec3(.31,.097,.067),mood.y),
                  smoothstep(120.,850.,d)*.52);
        if (above < -.5) discard;
        gl_FragColor = vec4(col, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  geometry.computeBoundingSphere();
  scene.add(mesh);
  // Break the silhouette at actual terrain height. One instanced stand of
  // tiered firs and one of fractured granite share the ridge's light and haze.
  const fir = firCrown();
  const needles = firNeedles();
  const crag = granite();
  function scatter(shape: THREE.BufferGeometry, trees: boolean, count: number) {
    const finish = trees ? new THREE.MeshLambertMaterial({
      vertexColors:true, emissive:0x0a1820, side:THREE.DoubleSide, map:needles, alphaTest:.32,
    }) : coastalStone(rock, waterY, clock, mood, field);
    if (trees) {
      // Match the air between the eye and the crowns to the neighbouring
      // slopes, also when the upper sky changes during twilight.
      finish.onBeforeCompile = shader => {
        shader.uniforms.mood = { value: mood };
        shader.fragmentShader = "uniform vec2 mood;\n" + shader.fragmentShader.replace(
          "#include <opaque_fragment>", `
            float mist=smoothstep(155.,850.,length(vViewPosition));
            vec3 horizon=mix(vec3(.022,.052,.098),vec3(.31,.097,.092),mood.y);
            outgoingLight=mix(outgoingLight,horizon,.34*mist+.055*mood.y);
            #include <opaque_fragment>`);
      };
    }
    const patch = new THREE.InstancedMesh(shape, finish, count);
    const pose = new THREE.Object3D(), color = new THREE.Color();
    const corner = new THREE.Vector3();
    let used = 0;
    for (let i = 0; i < count * 6 && used < count; i++) {
      const x = -770 + 660 * hash(i, 12);
      const z = spine(x) + (hash(i, 14) - .19) * 133;
      const y = ridgeHeight(x, z), high = y - waterY;
      if (trees ? high < 9 || Math.hypot(x+206,z+325) < 15 : high > 12 || high < -3) continue;
      const size = 3 + hash(i, 16) * 6;
      pose.position.set(x, y - (trees ? 1.4 : 1), z);
      pose.rotation.set(.12 * hash(i,18), i * 2.4, (hash(i,21) - .5) * (trees ? .18 : 1.2));
      const width = .76 + .52*hash(i,24);
      pose.scale.set(trees ? size*width : size*1.42, size*(trees ? .92 : .45+.40*hash(i,26)), size*width);
      pose.updateMatrix();
      patch.setMatrixAt(used, pose.matrix);
      if (!trees) {
        const vertices = shape.attributes.position;
        for (let j=0; j<vertices.count; j++) {
          corner.fromBufferAttribute(vertices,j).applyMatrix4(pose.matrix);
          sample(corner.x,corner.y,corner.z,false);
        }
      }
      color.setHex(trees ? 0x346052 : 0xc2c6ce).multiplyScalar(.76 + .52*hash(i,25));
      patch.setColorAt(used++, color);
    }
    patch.count = used;
    scene.add(patch);
    return () => { scene.remove(patch); patch.dispose(); shape.dispose(); finish.dispose(); };
  }
  const stopFirs = scatter(fir, true, 3200);
  const stopCrags = scatter(crag, false, 330);
  // A working light station gives the far ridge a readable scale from the lounge.
  const station = new THREE.Group();
  const towerX = -206, towerZ = -325;
  station.position.set(towerX, ridgeHeight(towerX, towerZ) - .38, towerZ);
  const masonry = new THREE.MeshStandardMaterial({
    color: 0xe3ddca, roughness: .88, bumpMap: rock.arm, bumpScale:.018, envMapIntensity:.57,
  });
  const metal = new THREE.MeshStandardMaterial({ color: 0x343a3d, roughness: .52, metalness: .57 });
  const beacon = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.1, 2.25, 1.29) });
  function part(shape: THREE.BufferGeometry, finish: THREE.Material, x: number, y: number, z: number) {
    const object = new THREE.Mesh(shape, finish);
    object.position.set(x, y, z);
    station.add(object);
  }
  part(new THREE.CylinderGeometry(1.45, 2.15, 12, 32), masonry, 0, 5.5, 0);
  part(new THREE.CylinderGeometry(2.24, 2.46, 1.1, 32), metal, 0, .24, 0);
  part(new THREE.CylinderGeometry(2.16, 1.52, .76, 32), metal, 0, 11.64, 0);
  // Narrow recessed lights follow the taper of the lighthouse.
  for (const y of [3.6,6.6,9.6]) {
    const radius = 2.15-(y+.5)*.70/12;
    const front = .47;
    const slit = new THREE.BoxGeometry(.44,.96,.18).rotateX(-.058).rotateY(front);
    part(slit,metal,Math.sin(front)*radius,y,Math.cos(front)*radius);
    const inner = new THREE.BoxGeometry(.23,.67,.08).rotateX(-.058).rotateY(front);
    part(inner,beacon,Math.sin(front)*(radius+.074),y,Math.cos(front)*(radius+.074));
  }
  for (const y of [12.05,12.56,13.02]) {
    part(new THREE.TorusGeometry(2.01,.04,5,36).rotateX(Math.PI/2),metal,0,y,0);
  }
  for (let i=0;i<16;i++) {
    const a=i*Math.PI/8;
    part(new THREE.CylinderGeometry(.034,.045,1.02,6),metal,2.01*Math.sin(a),12.52,2.01*Math.cos(a));
  }
  part(new THREE.CylinderGeometry(1.04, 1.04, 1.62, 12), beacon, 0, 12.8, 0);
  for (let i = 0; i < 8; i++) {
    const angle = Math.PI * i / 4;
    part(new THREE.CylinderGeometry(.085, .085, 1.68, 6), metal, Math.cos(angle) * 1.07, 12.81, Math.sin(angle) * 1.07);
  }
  part(new THREE.ConeGeometry(1.62, 1.5, 12), metal, 0, 14.3, 0);
  part(new THREE.CylinderGeometry(1.59,1.49,.16,24),metal,0,13.59,0);
  part(new THREE.CylinderGeometry(.035,.087,1.3,8),metal,0,15.45,0);
  part(new THREE.BoxGeometry(6.7, 2.8, 3.7), masonry, -5, .8, -.8);
  part(new THREE.BoxGeometry(7.2, .36, 4.2), metal, -5, 2.36, -.8);
  for (const x of [-7.1,-5.1,-3.1]) {
    part(new THREE.BoxGeometry(.88,1.34,.14),metal,x,1.22,1.06);
    part(new THREE.BoxGeometry(.60,.88,.10),beacon,x,1.22,1.11);
  }
  // Batch by finish; the entire land station takes three draw calls.
  station.updateMatrixWorld();
  for (const finish of [masonry, metal, beacon]) {
    const pieces = station.children.filter(o => (o as THREE.Mesh).material === finish) as THREE.Mesh[];
    const parts = pieces.map(o => o.geometry.applyMatrix4(o.matrix));
    const merged = mergeGeometries(parts)!;
    for (const o of pieces) { station.remove(o); o.geometry.dispose(); }
    station.add(new THREE.Mesh(merged, finish));
  }
  scene.add(station);
  // The lantern room's lamp turns: soft beams sweep the bay (see lighthouse.ts).
  const stopBeacon = buildBeacon(scene, station.position.clone().add(new THREE.Vector3(0, 12.8, 0)), clock);
  function dispose() {
    stopBeacon();
    stopFirs();
    needles.dispose();
    stopCrags();
    scene.remove(mesh, station);
    for (const child of station.children) (child as THREE.Mesh).geometry.dispose();
    for (const finish of [masonry, metal, beacon, material]) finish.dispose();
    geometry.dispose();
    canopyMap.dispose();
    profile.dispose();
  }
  return { profile, dispose };
}
