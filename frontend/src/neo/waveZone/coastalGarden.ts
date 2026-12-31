import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { cdn } from "../../staticCdn";
import { fetchGitAsset } from "../../gitAssets";
import { GitTextureLoader } from "./GitTextureLoader";
import { plantDunes } from "./dunePlanting";
import { roomHalfWidth, seaPush, seaScale, underResidence } from "./roomDimensions";

const shoreLine = (x: number) => -10.5 - .023 * x + .68 * Math.sin(x * .172 + .72) + .31 * Math.sin(x * .40 - 1.3);

function height(x: number, z: number) {
  const shore = shoreLine(x);
  const sand = Math.min(-.23, -.92 - (shore - z) * .27 - .07 * Math.sin(x * .67 + z * .25) - .045 * Math.sin(x * 1.8 - z * .9));
  const west = THREE.MathUtils.smoothstep(-x - roomHalfWidth, .15, 9);
  const front = THREE.MathUtils.smoothstep(z, -10.25, -5.8);
  const ridge = 2.65 + 1.15 * Math.sin(z * .227 + x * .13) + .52 * Math.cos(x * .37 - z * .21);
  // Multi-frequency rocky coastal terrace & wind-carved dune irregularity
  const irregular = .20 * Math.sin(x * 1.1 - z * .59)
    + .11 * Math.sin(x * 2.4 + z * 1.2) * Math.cos(z * 1.8)
    + .055 * Math.cos(x * 4.3 - z * 3.1);
  const shoreDepth = z - shore;
  const upperBeach = THREE.MathUtils.smoothstep(shoreDepth, .9, 4.3);
  const dune = .65 + .26 * Math.sin(.30*x + .37*z) + .24 * Math.cos(.14*x - .48*z);
  const perimeter = 1 - THREE.MathUtils.smoothstep(Math.max(Math.abs(x)/80,(z-16)/30), .91, 1);
  const inland = THREE.MathUtils.smoothstep(z,4,19) * (2.4 + 1.3*Math.sin(x*.29+z*.17)
    + .58*Math.sin(x*.67-z*.13) + .32*Math.cos(x*1.71+z*.28));
  return sand + perimeter * (west * front * (ridge + irregular) + upperBeach * dune + inland);
}

// The garden is drawn at seaScale and moved by -seaPush; nothing grows under the building.
const indoors = (x: number, z: number) => underResidence(x * seaScale, z * seaScale - seaPush, 1.2);

const pathCenter = (z: number) => -15.15 - .67 * Math.sin(.266 * z + .2);
const bollardZ = [-5.6, -1.1, 3.6, 8.15];

// Dense 3-tier coastal woodland outside the left panoramic glass (InstancedMesh = zero extra draw calls!).
// Foreground understory -> Midground pine & broadleaf grove -> Background tall forest ridge.
const planting = {
  "garden-pine": [
    // Midground grove strictly seated on the solid forested hill (z >= -3.0, zero cliff-edge overhang!)
    [-20.4, -2.0, 6.1], [-22.6, 1.4, 6.8], [-19.8, 4.9, 5.6],
    [-21.2, 8.6, 6.4], [-24.5, -2.6, 7.1], [-25.8, 0.4, 7.6],
    [-24.2, 4.2, 7.0], [-26.4, 7.8, 7.8], [-22.8, 11.4, 6.5],
    // Deep forest ridge backdrop (safely inland from ocean cliff)
    [-31.2, -2.4, 8.6], [-32.4, -0.2, 9.2], [-30.6, 3.4, 8.6],
    [-33.5, 6.9, 9.4], [-29.0, 10.6, 8.4], [-37.2, 1.2, 10.1],
    [-36.0, 5.4, 9.5], [-39.4, -1.2, 10.2], [-38.5, 8.8, 9.8], [-18.6, 12.2, 5.8],
  ],
  "garden-coastal-tree": [
    // Interlocking broadleaf coastal canopy (strictly inland, z >= -2.5)
    [-21.0, -.4, 5.8], [-19.4, 2.9, 4.9], [-20.8, 6.4, 5.6],
    [-23.8, -1.6, 6.7], [-25.2, 2.3, 7.2], [-23.4, 5.9, 6.5],
    [-25.6, 9.5, 7.4], [-22.4, 12.8, 6.8],
    // Upper canopy wall creating continuous woodland horizon
    [-29.8, -2.0, 8.0], [-28.8, 1.8, 7.9], [-31.4, 5.1, 8.5],
    [-30.2, 8.9, 8.0], [-35.0, -0.6, 9.3], [-34.6, 3.8, 8.9],
    [-33.2, 11.2, 8.6], [-38.0, 2.8, 9.6],
  ],
  "garden-searsia": [
    // Lush mid-story woodland shrubs softening trunks & boulders (z >= -3.0)
    [-17.8, -2.6, 2.5], [-18.2, -1.0, 2.5], [-17.4, 1.6, 2.9],
    [-18.6, 3.8, 3.3], [-17.8, 6.2, 2.7], [-18.4, 8.4, 2.4], [-17.2, 10.6, 2.6],
    [-21.8, -2.8, 3.2], [-22.2, -0.8, 3.2], [-21.4, 2.4, 3.6],
    [-22.6, 5.2, 3.5], [-21.9, 7.9, 3.1], [-23.8, 10.2, 3.4],
    [-26.2, -1.2, 3.8], [-25.8, 3.0, 3.5], [-26.8, 6.6, 3.7], [-16.6, 4.8, 2.0],
  ],
  "garden-grasses": [
    [-16.4, -4.8, .40], [-17.5, -4.6, .46],
    [-15.8, -4.4, .35], [-16.8, -4.0, .40], [-17.9, -3.5, .48], [-14.7, -3.6, .32],
    [-16.2, -2.5, .42], [-17.2, -1.9, .46], [-18.4, -1.4, .50], [-14.4, -1.2, .30],
    [-16.5, -.4, .44], [-17.8, .6, .48], [-18.9, 1.2, .52], [-14.2, .9, .31],
    [-16.8, 1.9, .42], [-17.8, 2.8, .38], [-18.6, 3.4, .48], [-14.1, 3.3, .29],
    [-16.4, 4.1, .45], [-17.5, 4.9, .48], [-18.8, 5.5, .42], [-14.5, 5.4, .32],
    [-16.7, 6.2, .46], [-17.6, 6.9, .50], [-18.5, 7.6, .46], [-14.8, 7.5, .34],
    [-16.2, 8.4, .42], [-17.4, 9.1, .46], [-18.7, 9.4, .54], [-15.2, 9.2, .34],
    [-16.7, 10.1, .36], [-14.6, 10.4, .34], [-19.8, -3.8, .50], [-20.6, -2.6, .54],
    [-20.2, 0.2, .56], [-21.0, 2.8, .54], [-20.4, 5.4, .52], [-21.2, 7.8, .56],
    [-23.2, -2.4, .58], [-23.6, 1.6, .56], [-22.8, 4.6, .54], [-23.4, 8.2, .58],
  ],
} satisfies Record<string, number[][]>;

// Continue the high canopy down the west ridge. Lower coastal trees occupy the
// near terrace between the old footpath and the elevated house.
planting["garden-pine"].push([-44,-2,9.1],[-48,5,8.7],[-40,-5,7.4],[-32,-5.8,6.3],[-24,-5.4,5.6],[-20,-5.8,4.5],
  [-13.4,-3.2,4.8],[-10.2,2.4,4.7],[-12,8.2,5.4],[-18,17,6.3]);
planting["garden-coastal-tree"].push([-35,-5.1,6.7],[-28,-4.8,6.4],[-21,-5,5.2],[-12.6,1.4,4.7],
  [-10.9,-4.5,3.7],[-8.1,-3.2,3.4],[-9.0,6.8,4.2],[-13.1,12.9,5.6],[-26,16,6.5]);
planting["garden-searsia"].push([-13,-5.5,2.7],[-10.2,-6.0,2.3],[-8,-5.9,1.8],[-7.2,-2.1,2.3],
  [-9,1.4,2.6],[-12.9,4.6,2.9],[-11,11,3.2],[-33,-6.8,2.8],[-24,-6.9,2.3],
  [8,-3.2,1.8],[12,-3.8,2.1],[16,1.2,2.4],[21,-3.5,1.8],[31,2.2,3.1],
  [42,-3,2.2],[55,1.8,3.1],[67,1.6,2.4],[-56,-2.5,3.1],[-66,1.3,2.9]);
planting["garden-coastal-tree"].push([11,4.5,4.5],[16,7.6,5.5],[20,4.4,4.8],[27,14.4,6.4],
  [41,11.5,6.6],[48,18.4,7.4],[61,12.5,5.2],[70,19.6,7.3],[-50,17,6.8],[-64,16,7.2],
  [-8,20,6.2],[3,23,6.9],[10,17,5.6]);

// A staggered windbreak beyond the observatory's landward glass gives the
// garden a near and middle distance while the opposite ocean windows stay open.
planting["garden-pine"].push([-11.8, .3, 5.8], [-7.7, 2.3, 5.5], [-4.6, 4.5, 6.4]);
planting["garden-coastal-tree"].push([-10.2, -.4, 4.1], [-6.1, 1.6, 4.3]);
planting["garden-searsia"].push([-11.4, -2.9, 2.4], [-8.4, -2.8, 2.2], [-6.6, -2.0, 2.6]);

// Low wind-pruned shrubs step the canopy down to the sand, instead of forest ending in a lawn.
{
  let seed = 7411;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let z = -8.6; z < 11.5; z += 1.15) for (let x = -44; x < -8; x += 1.35) {
    const px = x + random() * 1.1, pz = z + random() * .95;
    const y = height(px, pz);
    if (y < -.02 || pz - shoreLine(px) < (px > -13 ? 3.1 : 2.5) || (pz < 13 && pz > -7.4 && Math.abs(px - (-15.15 - .67 * Math.sin(.266 * pz + .2))) < 1.5)) continue;
    const drift = .5 + .3 * Math.sin(px * .47 - pz * .62) + .2 * Math.cos(px * .9 + pz * .33);
    if (random() > .16 + .50 * drift) continue;
    const shore = THREE.MathUtils.smoothstep(y, 0, 1.9);
    // Grasses stay knee-high; shrubs grow from dwarf scrub at the sand to head height inland.
    if (random() < .66) planting["garden-searsia"].push([px, pz, .50 + .70 * shore + .50 * random()]);
    else planting["garden-grasses"].push([px, pz, .20 + .22 * random()]);
  }
}

// Natural coastal basalt/granite boulders anchoring the dune slope cleanly inland of the surf
const boulderLayout: [number, number, number, number, number][] = [
  [-17.2, -6.4, 1.35, .75, 1.1],
  [-19.6, -5.8, 1.75, .98, 1.45],
  [-17.4, -4.6, 1.10, .62, .88],
  [-18.9, -1.2, 1.35, .78, 1.15],
  [-17.2, 1.9, .95, .52, .82],
  [-20.4, 3.8, 1.75, 1.02, 1.45],
  [-18.1, 6.1, 1.25, .68, 1.05],
  [-16.2, -5.4, .72, .42, .64],
  [-23.5, -5.2, 1.95, 1.10, 1.60],
];

function createBoulderGeometry(seed: number, rx: number, ry: number, rz: number, detail = 5) {
  const geo = new THREE.IcosahedronGeometry(1, detail);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i), vy = pos.getY(i), vz = pos.getZ(i);
    // Layered craggy angular basalt fracture displacement
    const n1 = Math.sin(vx * 2.7 + seed) * Math.cos(vy * 3.1 - seed * .7) * Math.sin(vz * 2.4 + seed * 1.3);
    const n2 = Math.sin(vx * 6.3 - vz * 5.2 + seed * 2.1) * Math.cos(vy * 5.8 + seed);
    const chip = Math.abs(Math.sin(vx * 9.1 + vy * 7.3 + seed)) * Math.abs(Math.sin(vz * 8.2 - vy * 5.9 + seed * 1.9));
    const ridge = .98 + 0.24 * n1 + 0.09 * n2 + .07 * chip;
    // Slightly flatter natural seated base
    const ySquash = vy < 0 ? vy * 0.62 : vy * (0.94 + 0.14 * Math.abs(n1));
    pos.setXYZ(i, vx * rx * ridge, ySquash * ry * ridge, vz * rz * ridge);
  }
  geo.computeVertexNormals();
  return geo;
}

export function buildCoastalGarden(scene: THREE.Scene, onShadowDirty?: () => void, manager?: THREE.LoadingManager) {
  const textures = new GitTextureLoader(manager).setCrossOrigin("anonymous");
  function map(path: string, color: boolean, repeat = true) {
    const t = textures.load(cdn(path));
    if (color) t.colorSpace = THREE.SRGBColorSpace;
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    return t;
  }

  // Higher-resolution dune & coastal slope mesh with natural rock/soil/grass tri-blending
  const ground = new THREE.PlaneGeometry(160, 60, 300, 116);
  ground.rotateX(-Math.PI / 2);
  ground.translate(0, 0, 16);
  const positions = ground.attributes.position;
  const uv = ground.attributes.uv;
  const colors = new Float32Array(positions.count * 3);
  const blends = new Float32Array(positions.count * 2); // x=forestFloor, y=rockyCliff
  const trees = Object.values(planting).flat();

  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i), z = positions.getZ(i);
    const h = height(x, z);
    // Taper the forest ground cleanly beneath the beach sand along the eastern (x -> -12.7) and ocean edges
    // so the rectangular PlaneGeometry edge NEVER clips sharply through the foreground wet beach!
    positions.setY(i, h - .034);
    uv.setXY(i, x * .34, z * .34);

    // Estimate local slope so steeper coastal embankments reveal rugged stone
    const hx = height(x + .45, z) - height(x - .45, z);
    const hz = height(x, z + .45) - height(x, z - .45);
    const slope = Math.hypot(hx, hz) / .9;

    let shade = 0;
    for (const [sx, sz, th] of trees) {
      const r = 1.15 + th * .24;
      const d2 = (x - sx) ** 2 + (z - sz) ** 2;
      if (d2 < r * r) shade = Math.max(shade, .30 * (1 - d2 / (r * r)));
    }
    const field = (.78 + .15 * Math.sin(x * .25 + z * .31) * Math.sin(z * .54 - x * .40)) * (1 - shade);
    const edge = THREE.MathUtils.smoothstep(z, -11.0, -7.2);
    // Natural meandering ochre-earth patches along walkway borders, under tree roots, and across gentle swells
    const distToPath = Math.abs(x - pathCenter(z));
    const pathShoulder = (1. - THREE.MathUtils.smoothstep(distToPath, .65, 2.35)) * .52;
    const organicOchre = .32
      + .34 * Math.sin(x * .28 + z * .19) * Math.cos(z * .34 - x * .22)
      + .20 * Math.sin(x * .62 - z * .51);
    const ochreWeight = THREE.MathUtils.clamp(organicOchre + pathShoulder + shade * .75 + .22 * (1 - edge), 0.08, 0.94);
    const rockWeight = THREE.MathUtils.clamp(THREE.MathUtils.smoothstep(slope, .48, .85) * .72 + (1 - edge) * .22
      + (1 - THREE.MathUtils.smoothstep(h + .22 * Math.sin(x * 1.7 + z * .9) + .14 * Math.sin(x * 3.9 - z * 2.6), -.15, .85)) * .95, 0, 1);
    blends[i * 2] = ochreWeight;
    blends[i * 2 + 1] = rockWeight;

    const glow = bollardZ.reduce((v, lampZ) => v + .26 * Math.exp(-.64 * ((x - pathCenter(lampZ) - .85) ** 2 + (z - lampZ) ** 2)), 0);
    colors.set([
      field * (.84 + .12 * edge) + glow * 1.05,
      field * (.86 + .12 * edge) + glow * .62,
      field * (.78 + .16 * edge) + glow * .24,
    ], i * 3);
  }
  ground.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  ground.setAttribute("terrainBlend", new THREE.BufferAttribute(blends, 2));
  ground.computeVertexNormals();

  const grassArm = map("/3d/walk/out/grass_ground_arm.webp", false);
  const grass = new THREE.MeshStandardMaterial({
    map: map("/3d/walk/out/grass_ground_diff.webp", true),
    normalMap: map("/3d/walk/out/grass_ground_nor.webp", false),
    roughnessMap: grassArm,
    aoMap: grassArm,
    aoMapIntensity: .70,
    roughness: .94,
    envMapIntensity: .26,
    vertexColors: true,
    normalScale: new THREE.Vector2(.95, .95),
  });
  const forestFloor = map("/3d/walk/out/forest_ground_06_diff.webp", true);
  const forestFloorNor = map("/3d/walk/out/forest_ground_06_nor.webp", false);
  const rockyDiff = map("/3d/walk/out/rocky_terrain_02_diff.webp", true);
  const rockyNor = map("/3d/walk/out/rocky_terrain_02_nor.webp", false);
  const rockyArm = map("/3d/walk/out/rocky_terrain_02_arm.webp", false);

  grass.onBeforeCompile = shader => {
    shader.uniforms.forestFloor = { value: forestFloor };
    shader.uniforms.forestFloorNor = { value: forestFloorNor };
    shader.uniforms.rockyDiff = { value: rockyDiff };
    shader.vertexShader = "attribute vec2 terrainBlend; varying vec2 vTerrainBlend; varying vec3 vGroundPos;\n" + shader.vertexShader
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvTerrainBlend = terrainBlend;\nvGroundPos = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = "uniform sampler2D forestFloor, forestFloorNor, rockyDiff; varying vec2 vTerrainBlend; varying vec3 vGroundPos;\n" + shader.fragmentShader
      .replace(
        "#include <map_fragment>",
        `vec2 uvG = vMapUv * 1.15;
         vec2 uvS = vMapUv * .92 + vec2(.17, .29);
         vec4 gRaw = texture2D(map, uvG);
         vec4 gMacro = texture2D(map, uvG * .37 + vec2(.41, .13));
         // Rich nocturnal coastal green grass grading (amplifies natural chlorophyll tones)
         float grassBlade = clamp((gRaw.g - gRaw.r) * 3.2 + .5, 0., 1.);
         vec3 greenGrass = mix(gRaw.rgb, gMacro.rgb, .28) * vec3(.66, .94, .50) * (.74 + .34 * grassBlade);

         // Rich warm Korean ochre / sienna forest soil (황토색 흙) with natural pebbles & humus
         vec4 sRaw = texture2D(forestFloor, uvS);
         vec4 sMacro = texture2D(forestFloor, uvS * .42 + vec2(.63, .21));
         vec3 ochreSoil = mix(sRaw.rgb, sMacro.rgb, .30) * vec3(1.22, .94, .66);

         // Crisp organic height-blended transition so grass tufts root naturally into ochre earth
         float microPatch = .5 + .28 * sin(vGroundPos.x * 1.35 + vGroundPos.z * .92) * cos(vGroundPos.z * 1.18 - vGroundPos.x * .74)
                          + .18 * (sRaw.r - gRaw.g);
         float soilMask = smoothstep(.34, .68, vTerrainBlend.x * .82 + microPatch * .36);
         vec3 forestMix = mix(greenGrass, ochreSoil, soilMask);

         vec4 rTex = texture2D(rockyDiff, 1.12 * vMapUv + vec2(.43, .19));
         diffuseColor.rgb *= mix(forestMix, rTex.rgb * vec3(.62, .66, .72), vTerrainBlend.y);`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `vec3 nGrass = texture2D(normalMap, vMapUv * 1.15).xyz * 2.0 - 1.0;
         vec3 nSoil  = texture2D(forestFloorNor, vMapUv * .92 + vec2(.17, .29)).xyz * 2.0 - 1.0;
         vec3 mapN = normalize(mix(nGrass, nSoil, clamp(vTerrainBlend.x, 0., 1.)));
         mapN.xy *= normalScale;
         normal = normalize(tbn * mapN);`,
      );
  };
  grass.addEventListener("dispose", () => { forestFloor.dispose(); forestFloorNor.dispose(); });
  const groundMesh = new THREE.Mesh(ground, grass);
  groundMesh.receiveShadow = true;
  scene.add(groundMesh);
  plantDunes(scene, height, pathCenter, shoreLine, indoors);

  // Sculpted 3D coastal basalt/granite boulders along the dune & shoreline transition
  const boulderMat = new THREE.MeshStandardMaterial({
    color: 0x9aa0a8,
    map: rockyDiff,
    normalMap: rockyNor,
    roughnessMap: rockyArm,
    aoMap: rockyArm,
    aoMapIntensity: .85,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughness: .90,
    metalness: .04,
    envMapIntensity: .28,
  });
  const boulderGeos: THREE.BufferGeometry[] = [];
  boulderLayout.forEach(([bx, bz, rx, ry, rz], idx) => {
    const bGeo = createBoulderGeometry(idx * 3.7 + 1.1, rx, ry, rz);
    const by = height(bx, bz) - ry * .26;
    bGeo.rotateY(idx * 1.45);
    bGeo.translate(bx, by, bz);
    boulderGeos.push(bGeo.index ? bGeo.toNonIndexed() : bGeo);
  });
  // Broken rock and cobbles gathered along the foot of the bank, where forest soil meets sand
  let rockSeed = 991;
  const rockRandom = () => (rockSeed = (Math.imul(rockSeed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 620 && boulderGeos.length < 150; i++) {
    const bx = -46 + 37 * rockRandom(), bz = -10.2 + 7.6 * rockRandom();
    const y = height(bx, bz);
    if (y < -.42 || y > .95 || bz - shoreLine(bx) < 2.2 || Math.sin(bx * .8 + bz * .5) < -.35 || Math.abs(bx - pathCenter(bz)) < 1.25) continue;
    const r = .05 + .34 * Math.pow(rockRandom(), 2.6);
    const g = createBoulderGeometry(i * 2.3, r * (1 + .5 * rockRandom()), r * (.55 + .3 * rockRandom()), r * (.85 + .4 * rockRandom()), 1);
    g.rotateY(rockRandom() * 6.28);
    g.translate(bx, y - r * .22, bz);
    boulderGeos.push(g.index ? g.toNonIndexed() : g);
  }
  const mergedBoulders = mergeGeometries(boulderGeos)!;
  boulderGeos.forEach(g => g.dispose());
  const boulderMesh = new THREE.Mesh(mergedBoulders, boulderMat);
  boulderMesh.castShadow = true;
  boulderMesh.receiveShadow = true;
  scene.add(boulderMesh);

  // Dry-laid basalt seat wall on the downhill side of the garden path. Each course
  // follows the land independently so joints turn with the curve and stay rooted.
  const blocks: THREE.BufferGeometry[] = [];
  for (let course = 0; course < 3; course++) {
    for (let bay = 0; bay < 19; bay++) {
      const z = -6.2 + bay * .86 + (course % 2) * .42;
      const x = pathCenter(z) + 1.20;
      const shoulder = height(x, z);
      const yaw = Math.atan2(pathCenter(z + .4) - pathCenter(z - .4), .8);
      const block = new THREE.BoxGeometry(.38 - .02 * course, .16, .835);
      const uv = block.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, .43 * uv.getX(i) + bay * .29, .15 * uv.getY(i) + course * .27);
      blocks.push(block.rotateY(yaw).translate(x, shoulder + .05 + .165 * course, z));
    }
  }
  const wall = new THREE.Mesh(mergeGeometries(blocks)!, boulderMat);
  blocks.forEach(g => g.dispose());
  wall.castShadow = wall.receiveShadow = true;
  scene.add(wall);

  // Curved interlocking concrete paver walkway with full ARM roughness/AO relief
  const path = new THREE.PlaneGeometry(2, 20, 6, 96);
  path.rotateX(-Math.PI / 2);
  path.translate(0, 0, 2.7);
  const p = path.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const z = p.getZ(i), x = pathCenter(z) + p.getX(i) * .72;
    p.setXYZ(i, x, height(x, z) + .028, z);
    path.attributes.uv.setXY(i, p.getX(i) * .72, z * .74);
  }
  path.computeVertexNormals();
  const paverArm = map("/3d/walk/out/interlocking_concrete_pavers_arm.webp", false);
  const pathMesh = new THREE.Mesh(path, new THREE.MeshStandardMaterial({
    map: map("/3d/walk/out/interlocking_concrete_pavers_diff.webp", true),
    normalMap: map("/3d/walk/out/interlocking_concrete_pavers_nor.webp", false),
    roughnessMap: paverArm,
    aoMap: paverArm,
    aoMapIntensity: .80,
    normalScale: new THREE.Vector2(.85, .85),
    color: 0x86827a,
    roughness: .86,
    envMapIntensity: .26,
  }));
  pathMesh.receiveShadow = true;
  scene.add(pathMesh);

  // Architectural louvered bronze coastal path bollards + real warm landscape spill lights
  const darkMetal = new THREE.MeshStandardMaterial({ color: 0x3b3530, roughness: .42, metalness: .78, envMapIntensity: .65 });
  const warmLamp = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.4, 1.92, .84) });
  const posts: THREE.BufferGeometry[] = [], caps: THREE.BufferGeometry[] = [];
  for (const z of bollardZ) {
    const x = pathCenter(z) + .93, y = height(x, z);
    // Cylindrical architectural bollard body + base flange + louvered top hood
    posts.push(new THREE.CylinderGeometry(.075, .085, .04, 16).translate(x, y + .02, z));
    posts.push(new THREE.CylinderGeometry(.052, .054, .46, 18).translate(x, y + .25, z));
    posts.push(new THREE.CylinderGeometry(.068, .064, .035, 18).translate(x, y + .565, z));
    // Recessed anti-glare horizontal louver rings
    for (const ly of [.495, .522, .545]) {
      posts.push(new THREE.CylinderGeometry(.058, .058, .008, 18).translate(x, y + ly, z));
    }
    caps.push(new THREE.CylinderGeometry(.044, .044, .072, 16).translate(x, y + .515, z));
  }
  const postMesh = mergeGeometries(posts)!, capMesh = mergeGeometries(caps)!;
  [...posts, ...caps].forEach(g => g.dispose());
  const bollardsObj = new THREE.Mesh(postMesh, darkMetal);
  bollardsObj.castShadow = true;
  bollardsObj.receiveShadow = true;
  scene.add(bollardsObj, new THREE.Mesh(capMesh, warmLamp));

  // Consolidated high-impact warm landscape uplights (2 surgical lights instead of 4 = 50% less outdoor light cost!)
  for (const [lx, lz, intensity, dist, lift] of [
    [-19.6, -3.4, 24, 17, 1.1],  // hero coastal pine, shore boulders & walkway foreground uplight
    [-18.4, 3.2, 22, 16, 0.95],  // walkway curve, ochre earth & deeper woodland canopy uplight
  ]) {
    const y = height(lx, lz);
    const l = new THREE.PointLight(0xffb468, intensity, dist, 1.9);
    l.position.set(lx, y + lift, lz);
    scene.add(l);
  }

  // ================= SCANNED CC0 COASTAL FLORA =================
  const controller = new AbortController();
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const placePlants = async (species: string, planted: number[][]) => {
    const points = planted.filter(([x, z]) => !indoors(x, z));
    // A species-wide bounding sphere intersects even a camera facing open
    // water. Small cells allow Three to cull entire stands for each camera
    // (including the floor reflection) without reducing plant density.
    const cells = new Map<string, number[]>();
    points.forEach(([x, z], i) => {
      const key = Math.floor(x / 12) + "/" + Math.floor(z / 10);
      const cell = cells.get(key);
      if (cell) cell.push(i);
      else cells.set(key, [i]);
    });
    if (!cells.size) return;
    const assetKey = "/3d/wave-zone/" + species + ".glb";
    manager?.itemStart(assetKey);
    try {
      const response = await fetchGitAsset(cdn(assetKey), { signal: controller.signal });
      if (!response.ok) throw new Error("Missing mesh for " + species);
      const buffer = await response.arrayBuffer();
      if (controller.signal.aborted) return;
      const { scene: source } = await loader.parseAsync(buffer, "");
      const bounds = new THREE.Box3().setFromObject(source);
      const center = bounds.getCenter(new THREE.Vector3());
      const modelHeight = bounds.max.y - bounds.min.y;
      const origin = new THREE.Matrix4().makeTranslation(-center.x, -bounds.min.y, -center.z);
      const object = new THREE.Object3D(), adjusted = new THREE.Matrix4(), instance = new THREE.Matrix4();
      source.traverse(node => {
        if (!(node instanceof THREE.Mesh)) return;
        const materials = Array.isArray(node.material) ? node.material : [node.material];
        if (controller.signal.aborted) {
          node.geometry.dispose();
          for (const m of materials) {
            for (const t of Object.values(m)) if (t instanceof THREE.Texture) {
              t.dispose();
              if (typeof ImageBitmap !== "undefined" && t.image instanceof ImageBitmap) t.image.close();
            }
            m.dispose();
          }
          return;
        }
        for (const m of materials) {
          if (!(m instanceof THREE.MeshStandardMaterial)) continue;
          m.envMapIntensity = m.alphaTest > 0 ? .12 : .24;
          if (m.alphaTest > 0) {
            m.roughness = .94;
            m.metalness = 0;
            m.color.multiply(new THREE.Color(0xcbd8c6));
          }
        }
        adjusted.multiplyMatrices(origin, node.matrixWorld);
        for (const cell of cells.values()) {
          const mesh = new THREE.InstancedMesh(node.geometry, node.material, cell.length);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          cell.forEach((i, slot) => {
            const [x, z, h] = points[i];
            const scale = h / modelHeight;
            // Seat roots firmly into sloped coastal terrain so no trunk edge ever hovers above ground
            object.position.set(x, height(x, z) - Math.min(.46, h * .095), z);
            object.scale.set(scale * (.91 + .23 * Math.sin(i * 2.57 + 1)), scale, scale);
            object.rotation.set(.019 * Math.cos(i * 2.8), i * 2.34 + species.length, .044 * Math.sin(i * 1.7));
            object.updateMatrix();
            mesh.setMatrixAt(slot, instance.multiplyMatrices(object.matrix, adjusted));
            // Slight shifts between individual crowns keep the repeated scans from reading as clones.
            const tint = .5 + .5 * Math.sin(i * 3.71 + x * .29);
            mesh.setColorAt(slot, new THREE.Color().setRGB(.79 + .20 * tint, .86 + .12 * tint, .75 + .17 * tint));
          });
          mesh.computeBoundingSphere();
          mesh.name = "Wave Zone " + species;
          scene.add(mesh);
        }
        onShadowDirty?.();
      });
    } finally {
      manager?.itemEnd(assetKey);
    }
  };
  for (const [name, points] of Object.entries(planting)) {
    void placePlants(name, points).catch(error => { if (!controller.signal.aborted) console.warn("Wave Zone garden", error); });
  }
  // Both shores use the same physical stone maps. The garden's standard
  // material owns these textures and the scene disposes them once.
  return { dispose: () => controller.abort(), rock: { color: rockyDiff, normal: rockyNor, arm: rockyArm } };
}
