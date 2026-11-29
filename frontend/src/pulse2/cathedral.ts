/**
 * Biomechanical Liquid-Chrome Cathedral & Abyssal Dive Tunnel
 * Sculpted 1:1 from concept art (docs/screenshot1.png & docs/screenshot2.png):
 *  - Walk Chamber: monumental dark liquid-chrome bio-organic vault arches curving into a
 *    visible blazing ceiling oculus (y = 9.8m), backlit sapphire upper skylight lobes,
 *    crisp curved left/right Gothic arcade galleries, sculpted dark-chrome curved floor
 *    curbings with recessed ice-cyan LED strips, gossamer god-ray strands, and sweeping
 *    orbital plasma filaments.
 *  - Dive Tunnel: colossal dark liquid-chrome concentric gallery rings lined with crisp
 *    48-bay illuminated arched sapphire windows, bold sweeping S-curve chrome ribs framing
 *    the corners, blazing upper portal crown ring, crisp gossamer vertical light filaments,
 *    floating razor-faceted crystal diamond shards, and radiant bottom vanishing vortex core.
 *
 * All static geometry is aggressively merged into minimal draw calls for locked 60 FPS.
 */
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

type U = Record<string, { value: unknown }>;
const lerp = THREE.MathUtils.lerp;

/** High-contrast dark liquid-chrome HDR PMREM studio environment so dark titanium/mercury arches
 *  catch razor-sharp silver-white & electric-cyan specular highlights against deep obsidian blacks. */
export function buildCathedralEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
  const env = new THREE.Scene();
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(60, 64, 32),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      vertexShader: `varying vec3 vD; void main(){ vD = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: /* glsl */`
        varying vec3 vD;
        void main() {
          vec3 d = normalize(vD);
          float y = d.y;
          float az = atan(d.z, d.x);
          // Pitch-dark obsidian base for true liquid-mercury metallic contrast
          vec3 c = vec3(0.001, 0.004, 0.012);
          // Blazing overhead oculus skylight (throws crisp silver-white highlights onto chrome curves)
          c += vec3(0.70, 0.94, 1.0) * pow(max(0.0001, y), 18.0) * 14.0;
          // Secondary saturated electric-sapphire skylight ring
          c += vec3(0.06, 0.52, 1.0) * exp(-pow((y - 0.54) * 5.8, 2.0)) * 3.8;
          // Crisp cyan horizon arcade reflection strip
          c += vec3(0.05, 0.48, 1.0) * exp(-abs(y - 0.04) * 14.0) * 2.4;
          // Intense electric-cyan abyss reflection from below (rim-lights undersides of arches & tunnel rings)
          c += vec3(0.14, 0.72, 1.0) * pow(max(0.0001, -y), 3.6) * 4.4;
          // Razor-sharp studio reflection strips so curved chrome reads as wet liquid mercury!
          float strips = pow(max(0.0001, 0.5 + 0.5 * sin(az * 10.0)), 36.0);
          float thinStrips = pow(max(0.0001, 0.5 + 0.5 * sin(az * 22.0 + 0.9)), 54.0);
          c += vec3(0.45, 0.86, 1.0) * strips * smoothstep(-0.55, 0.72, y) * 5.5;
          c += vec3(0.92, 0.98, 1.0) * thinStrips * smoothstep(-0.35, 0.5, y) * 3.8;
          gl_FragColor = vec4(c, 1.0);
        }`,
    }),
  );
  env.add(sky);
  const pm = new THREE.PMREMGenerator(renderer);
  const tex = pm.fromScene(env, 0.012).texture;
  sky.geometry.dispose();
  (sky.material as THREE.Material).dispose();
  pm.dispose();
  return tex;
}

/** Sculpted elliptical/organic tapered tube along a curve with muscular organic fluting. */
export function buildOrganicTube(
  curve: THREE.Curve<THREE.Vector3>,
  seg: number,
  rad: number,
  r0: number,
  r1: number,
  fluteAmp = 0.14,
  fluteFreq = 4,
  squash = 1.0,
) {
  const frames = curve.computeFrenetFrames(seg, false);
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= seg; i++) {
    const u = i / seg;
    const p = curve.getPointAt(u);
    const baseFlare = 1 + 0.36 * Math.exp(-u * 6.0);
    const organicWave = 1 + 0.05 * Math.sin(u * Math.PI * 4.0);
    const baseR = lerp(r0, r1, Math.pow(u, 0.68)) * baseFlare * organicWave;
    for (let j = 0; j <= rad; j++) {
      const v = (j / rad) * Math.PI * 2;
      const flute = 1 + fluteAmp * Math.cos(v * fluteFreq + u * 2.6);
      const rA = baseR * flute;
      const rB = baseR * flute * squash;
      const nx = frames.normals[i].x * Math.cos(v) * rA + frames.binormals[i].x * Math.sin(v) * rB;
      const ny = frames.normals[i].y * Math.cos(v) * rA + frames.binormals[i].y * Math.sin(v) * rB;
      const nz = frames.normals[i].z * Math.cos(v) * rA + frames.binormals[i].z * Math.sin(v) * rB;
      pos.push(p.x + nx, p.y + ny, p.z + nz);
      uv.push(u, j / rad);
    }
  }
  for (let i = 0; i < seg; i++) {
    for (let j = 0; j < rad; j++) {
      const a = i * (rad + 1) + j;
      const b = a + rad + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Shared photorealistic dark obsidian liquid-chrome PBR shader (sleek dark metal + crisp specular rims,
 *  NO cartoon neon outlines — relies on HDR studio reflections + subtle grazing ice-cyan glint!). */
export function createLiquidChromeMaterial(u: U, common: string): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0x0b121e,
    metalness: 0.98,
    roughness: 0.085,
    envMapIntensity: 3.4,
  });
  mat.customProgramCacheKey = () => "pb2-liquid-chrome-v3";
  mat.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec2 aRibMeta;\nvarying vec2 vRib; varying vec3 vRibW; varying vec2 vRibMeta;")
      .replace("#include <uv_vertex>", "#include <uv_vertex>\nvRib = uv; vRibMeta = aRibMeta;")
      .replace("#include <project_vertex>", "#include <project_vertex>\nvRibW = (modelMatrix*vec4(transformed,1.0)).xyz;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec2 vRib; varying vec3 vRibW; varying vec2 vRibMeta;\n${common}`)
      .replace("#include <emissivemap_fragment>", /* glsl */`#include <emissivemap_fragment>
        {
          float u = vRib.x;
          float phase = vRibMeta.x;
          vec3 Vr = normalize(vViewPosition);
          float ndv = clamp(1.0 - abs(dot(normal, Vr)), 0.0001, 1.0);
          // Crisp razor-narrow grazing chrome edge sheen (keeps body of arches sleek dark liquid metal!)
          float sharpRim = pow(ndv, 5.2);
          float dFocus = length(vRibW - uFocus);
          float nearAmt = 0.22 + 0.78 * exp(-dFocus / 18.0);
          float sp = uTime * (1.0 + uBass * 1.8);
          float pulse = pow(max(0.0001, 0.5 + 0.5 * sin(u * 14.0 - sp + phase)), 14.0) * (0.28 + uEnergy * 0.65 + uBeat * 0.4);

          vec3 ice = mix(uMood * 1.25, vec3(0.55, 0.90, 1.0), 0.36);
          totalEmissiveRadiance += ice * sharpRim * (0.42 + pulse * 0.55 + uBeat * 0.25) * nearAmt;
        }`);
  };
  return mat;
}

function tagMeta(g: THREE.BufferGeometry, phase: number, slots: number) {
  const count = g.attributes.position.count;
  const meta = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    meta[i * 2] = phase;
    meta[i * 2 + 1] = slots;
  }
  g.setAttribute("aRibMeta", new THREE.BufferAttribute(meta, 2));
  return g;
}

/**
 * Builds the complete Walk Chamber architecture matching docs/screenshot1.png:
 *  - Monumental dark liquid-chrome bio-organic vault arches curving boldly into a visible y=9.8m oculus
 *  - Interlacing upper vault canopy web & backlit glowing sapphire skylight lobes
 *  - Crisp curved left/right illuminated Gothic colonnade arcade galleries
 *  - 3D sculpted curved dark-chrome floor curbings + vivid recessed cyan walkway LED strips
 *  - Delicate sweeping orbital plasma filaments & fine vertical hanging light strands
 */
export function buildWalkCathedral(
  chamber: THREE.Group,
  u: U,
  common: string,
  noise: string,
  chromeMat: THREE.MeshStandardMaterial,
  portalR: number,
) {
  const OCULUS_Y = 9.8;
  const OCULUS_R = 2.75;

  // 1. MONUMENTAL BIO-ORGANIC LIQUID-CHROME VAULT ARCHES (dramatically curved like screenshot1.png!)
  // Symmetrical placement: leaves the +Z camera aisle wide open while framing left/right + hero backdrop!
  const archAngles = [
    -Math.PI * 0.14, -Math.PI * 0.36, -Math.PI * 0.64, -Math.PI * 0.86, // dramatic backdrop + mid-flanks
    Math.PI * 0.06, Math.PI * 0.94,                                     // foreground side framing pillars
    Math.PI * 0.24, Math.PI * 0.76,                                     // outer foreground ribs
  ];
  const chromeGeos: THREE.BufferGeometry[] = [];

  archAngles.forEach((a, idx) => {
    const dir = (r: number, y: number, dA = 0) =>
      new THREE.Vector3(Math.cos(a + dA) * r, y, Math.sin(a + dA) * r);

    // Primary colossal sweeping Gothic arch pillar (bold flared dark-chrome base -> bows outward -> vaults into oculus!)
    const mainCurve = new THREE.CatmullRomCurve3([
      dir(10.6, -0.35, 0),
      dir(11.8, 2.4, 0.02),
      dir(10.8, 5.4, 0.05),
      dir(7.6, 8.1, 0.03),
      dir(4.4, 9.45, 0.01),
      dir(OCULUS_R + 0.12, OCULUS_Y, 0),
    ], false, "centripetal");
    chromeGeos.push(tagMeta(buildOrganicTube(mainCurve, 38, 10, 1.18, 0.42, 0.16, 4, 0.74), idx * 1.1, 0));

    // Twin organic sinew branches peeling off the arch & weaving into the upper Gothic vault canopy!
    for (const side of [-1, 1]) {
      const twinCurve = new THREE.CatmullRomCurve3([
        dir(11.3, -0.3, side * 0.13),
        dir(12.2, 2.2, side * 0.10),
        dir(10.6, 5.2, side * 0.05),
        dir(8.4, 7.8, side * 0.15),
        dir(5.6, 9.15, side * 0.26),
        dir(OCULUS_R + 0.25, OCULUS_Y + 0.1, side * 0.36),
      ], false, "centripetal");
      chromeGeos.push(tagMeta(buildOrganicTube(twinCurve, 30, 8, 0.44, 0.20, 0.12, 3, 0.8), idx * 1.1 + side * 0.5, 0));

      // Lateral Gothic vault branch curving across the backlit blue ceiling skylight lobes!
      const bridgeCurve = new THREE.CatmullRomCurve3([
        dir(10.4, 5.8, side * 0.04),
        dir(9.8, 8.1, side * 0.18),
        dir(7.4, 9.3, side * 0.34),
        dir(4.6, 9.75, side * 0.44),
      ], false, "centripetal");
      chromeGeos.push(tagMeta(buildOrganicTube(bridgeCurve, 22, 7, 0.28, 0.14, 0.10, 3, 0.84), idx * 0.8 + side, 0));
    }

    // Sweeping low root buttress hugging the wet mirror floor
    const buttress = new THREE.CatmullRomCurve3([
      dir(14.8, -0.2, 0),
      dir(12.6, 0.9, 0.02),
      dir(11.4, 3.0, 0.02),
    ], false, "centripetal");
    chromeGeos.push(tagMeta(buildOrganicTube(buttress, 16, 8, 0.68, 0.36, 0.14, 4, 0.68), idx * 0.7, 0));
  });

  // Sculpted Liquid-Chrome Oculus Rim directly visible at top-center (y = 9.8m)
  const oculusRim = new THREE.TorusGeometry(OCULUS_R + 0.2, 0.34, 14, 72);
  oculusRim.rotateX(Math.PI / 2);
  oculusRim.translate(0, OCULUS_Y, 0);
  chromeGeos.push(tagMeta(oculusRim, 0, 0));

  const outerCrown = new THREE.TorusGeometry(7.2, 0.30, 12, 72);
  outerCrown.rotateX(Math.PI / 2);
  outerCrown.translate(0, OCULUS_Y - 0.85, 0);
  chromeGeos.push(tagMeta(outerCrown, 1.5, 0));

  // 2. SCULPTED 3D FLOOR CURBINGS & CURVED WALKWAY CHANNELS (exact screenshot1.png foreground!)
  for (const side of [-1, 1]) {
    // Inner sleek liquid-chrome floor curbing curving from the circular portal right toward camera corners!
    const innerCurb = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * (portalR + 0.55), 0.04, 0.6),
      new THREE.Vector3(side * (portalR + 1.25), 0.05, 3.6),
      new THREE.Vector3(side * 3.6, 0.06, 6.8),
      new THREE.Vector3(side * 3.3, 0.06, 11.8),
      new THREE.Vector3(side * 4.2, 0.07, 18.5),
    ]);
    chromeGeos.push(tagMeta(buildOrganicTube(innerCurb, 36, 8, 0.18, 0.24, 0.05, 2, 0.36), side * 2.0, 0));

    // Outer sculpted sweeping S-curb framing the glowing cyan floor channel
    const outerCurb = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * (portalR + 2.8), 0.06, -1.2),
      new THREE.Vector3(side * 7.2, 0.07, 3.0),
      new THREE.Vector3(side * 5.6, 0.07, 6.8),
      new THREE.Vector3(side * 6.4, 0.08, 11.6),
      new THREE.Vector3(side * 8.2, 0.10, 18.0),
    ]);
    chromeGeos.push(tagMeta(buildOrganicTube(outerCurb, 36, 8, 0.25, 0.32, 0.06, 2, 0.34), side * 3.1, 0));
  }
  // Raised sculpted dark-chrome collar ring encircling the circular abyss portal
  const portalOuterCollar = new THREE.TorusGeometry(portalR + 1.35, 0.15, 10, 96);
  portalOuterCollar.rotateX(Math.PI / 2);
  portalOuterCollar.scale(1, 0.34, 1);
  portalOuterCollar.translate(0, 0.045, 0);
  chromeGeos.push(tagMeta(portalOuterCollar, 0.5, 0));

  const mergedChrome = mergeGeometries(chromeGeos, false);
  chromeGeos.forEach(g => g.dispose());
  if (mergedChrome) {
    mergedChrome.computeBoundingSphere();
    const m = new THREE.Mesh(mergedChrome, chromeMat);
    m.matrixAutoUpdate = false;
    m.updateMatrix();
    chamber.add(m);
  }

  // 3. VIVID RECESSED ICE-CYAN FLOOR CHANNEL STRIPS (exact screenshot1.png glowing blue tracks!)
  const stripMat = new THREE.ShaderMaterial({
    uniforms: { ...u },
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: /* glsl */`${common} varying vec2 vUv;
      void main() {
        float pulse = 0.78 + 0.22 * sin(vUv.x * 14.0 - uTime * (1.2 + uBass * 1.8));
        float edge = 1.0 - smoothstep(0.0, 0.45, abs(vUv.y - 0.5));
        vec3 c = mix(uMood * 1.15, vec3(0.45, 0.82, 1.0), 0.30);
        gl_FragColor = vec4(c * (0.58 + uEnergy * 0.38 + uBeat * 0.22) * pulse * (0.45 + 0.55 * edge), 1.0);
      }`,
  });
  const stripGeos: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const ledCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * (portalR + 0.85), 0.025, 0.8),
      new THREE.Vector3(side * (portalR + 1.55), 0.025, 3.6),
      new THREE.Vector3(side * 4.02, 0.025, 6.8),
      new THREE.Vector3(side * 3.74, 0.025, 11.8),
      new THREE.Vector3(side * 4.7, 0.025, 18.5),
    ]);
    stripGeos.push(new THREE.TubeGeometry(ledCurve, 36, 0.042, 5, false));

    const outerLed = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * (portalR + 2.45), 0.025, -0.8),
      new THREE.Vector3(side * 6.75, 0.025, 3.0),
      new THREE.Vector3(side * 5.2, 0.025, 6.8),
      new THREE.Vector3(side * 5.95, 0.025, 11.6),
      new THREE.Vector3(side * 7.75, 0.025, 18.0),
    ]);
    stripGeos.push(new THREE.TubeGeometry(outerLed, 36, 0.036, 5, false));
  }
  const mergedStrips = mergeGeometries(stripGeos, false);
  stripGeos.forEach(g => g.dispose());
  if (mergedStrips) {
    const sm = new THREE.Mesh(mergedStrips, stripMat);
    sm.matrixAutoUpdate = false;
    sm.updateMatrix();
    chamber.add(sm);
  }

  // 4. CRISP CURVED ILLUMINATED GOTHIC ARCADE GALLERIES (exact screenshot1.png left/right glowing colonnade!)
  const arcadeMat = new THREE.ShaderMaterial({
    uniforms: { ...u },
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    vertexShader: `varying vec2 vUv; varying vec3 vW; void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.0); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: /* glsl */`${common}${noise} varying vec2 vUv; varying vec3 vW;
      void main() {
        float a = vUv.x * 48.0; // 48 crisp narrow Gothic arched alcoves curving around the perimeter
        float cellX = fract(a) - 0.5;
        float y = vUv.y; // 0 = floor .. 1 = ceiling (y = 11.5m)
        // Lower colonnade arched blue alcoves (y = 0.04..0.34 => ~0.5m..3.9m, exact screenshot1 scale!)
        float archH = 0.28 - cellX * cellX * 0.92;
        float lowerBay = smoothstep(0.03, 0.07, y) * (1.0 - smoothstep(archH - 0.02, archH + 0.015, y))
                       * (1.0 - smoothstep(0.24, 0.34, abs(cellX)));
        // Bright sapphire glow strongest at the lower center of each arched alcove
        float alcoveGrad = smoothstep(0.28, 0.05, y) * (1.0 - abs(cellX) * 2.2);
        // Subtle upper vaulted blue skylight glow behind the high chrome arches
        float upperCell = fract(vUv.x * 16.0) - 0.5;
        float upperBay = smoothstep(0.62, 0.74, y) * (1.0 - smoothstep(0.88, 0.98, y))
                       * (1.0 - smoothstep(0.20, 0.38, abs(upperCell)));
        float n = 0.78 + 0.22 * n3(vec3(vW.xz * 0.14, uTime * 0.1));
        vec3 darkWall = vec3(0.004, 0.010, 0.022);
        vec3 cyanBay = mix(vec3(0.02, 0.30, 0.88), vec3(0.38, 0.78, 1.0), clamp(alcoveGrad * 0.8, 0.0, 0.85));
        vec3 col = darkWall + cyanBay * (lowerBay * (0.30 + 0.56 * alcoveGrad) + upperBay * 0.38) * n * (0.65 + uEnergy * 0.35 + uBeat * 0.18);
        float alpha = clamp(0.92 * (1.0 - smoothstep(0.88, 1.0, y)) + lowerBay * 0.1, 0.0, 1.0);
        gl_FragColor = vec4(col, alpha);
      }`,
  });
  const galleryWall = new THREE.Mesh(new THREE.CylinderGeometry(16.8, 17.8, 11.4, 72, 1, true), arcadeMat);
  galleryWall.position.y = 5.6;
  galleryWall.matrixAutoUpdate = false;
  galleryWall.updateMatrix();
  chamber.add(galleryWall);

  // Backlit sapphire skylight dome behind the branching upper chrome vault ribs (exact screenshot1.png upper blue skylights!)
  const domeMat = new THREE.ShaderMaterial({
    uniforms: { ...u },
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.BackSide,
    vertexShader: `varying vec3 vW; void main(){ vec4 w=modelMatrix*vec4(position,1.0); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: /* glsl */`${common}${noise} varying vec3 vW;
      void main() {
        float r = length(vW.xz);
        float a = atan(vW.z, vW.x);
        // Calm glowing circular oculus core + 8 backlit sapphire skylight pockets (zero blinding glare!)
        float oculus = exp(-pow(max(0.0, r - 2.3) * 0.72, 2.0)) * 0.52;
        float lobes = pow(max(0.0001, 0.5 + 0.5 * cos(a * 8.0 + 0.3)), 1.9)
                    * smoothstep(2.9, 4.4, r) * (1.0 - smoothstep(8.6, 14.5, r)) * 0.62;
        float lattice = 0.50 + 0.50 * smoothstep(0.15, 0.45, abs(sin(a * 24.0 + r * 1.4)))
                             * smoothstep(0.15, 0.45, abs(sin(a * 24.0 - r * 1.4)));
        vec3 col = mix(vec3(0.02, 0.36, 0.88), vec3(0.48, 0.78, 0.96), clamp(oculus * 0.38 + lobes * 0.16, 0.0, 0.65));
        gl_FragColor = vec4(col * (oculus + lobes * lattice) * (0.62 + uEnergy * 0.28 + uBeat * 0.12), 1.0);
      }`,
  });
  const ceilingDome = new THREE.Mesh(new THREE.SphereGeometry(17.5, 48, 20, 0, Math.PI * 2, 0, Math.PI * 0.45), domeMat);
  ceilingDome.scale.set(1, 0.36, 1);
  ceilingDome.position.y = 3.5;
  ceilingDome.matrixAutoUpdate = false;
  ceilingDome.updateMatrix();
  chamber.add(ceilingDome);

  // 5. DELICATE SWEEPING ORBITAL ENERGY FILAMENTS CROSSING THE CHAMBER (exact screenshot1.png trails!)
  const trailMat = new THREE.ShaderMaterial({
    uniforms: { ...u },
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    vertexShader: `attribute float aK; varying vec2 vUv; varying float vK; void main(){ vUv=uv; vK=aK; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: /* glsl */`${common} varying vec2 vUv; varying float vK;
      void main() {
        float u = vUv.x;
        float run = pow(max(0.0001, 0.5 + 0.5 * sin(u * 22.0 - uTime * (1.5 + uMid * 2.4) + vK * 3.1)), 12.0);
        float sparkle = pow(max(0.0001, 0.5 + 0.5 * sin(u * 96.0 + uTime * 3.6 + vK * 7.0)), 32.0);
        vec3 col = mix(vec3(0.05, 0.58, 1.0), vec3(0.84, 0.98, 1.0), clamp(run * 0.5 + sparkle * 0.85, 0.0, 1.0));
        float k = (0.16 + run * 0.95 + sparkle * 1.9) * (0.65 + uEnergy * 0.55 + uBeat * 0.3);
        gl_FragColor = vec4(col * k, 1.0);
      }`,
  });
  const trailGeos: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 3; k++) {
    const pts: THREE.Vector3[] = [];
    const R = 6.2 + k * 2.2;
    const baseY = 2.6 + k * 1.35;
    const tilt = (k === 1 ? -1 : 1) * (1.25 + k * 0.5);
    for (let i = 0; i <= 72; i++) {
      const t = (i / 72) * Math.PI * 2;
      const r = R + 0.95 * Math.sin(t * 2.0 + k);
      pts.push(new THREE.Vector3(Math.cos(t) * r, baseY + Math.sin(t + k * 1.2) * tilt, Math.sin(t) * r));
    }
    const g = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 128, 0.015 + k * 0.004, 4, true);
    const ak = new Float32Array(g.attributes.position.count).fill(k);
    g.setAttribute("aK", new THREE.BufferAttribute(ak, 1));
    trailGeos.push(g);
  }
  const mergedTrails = mergeGeometries(trailGeos, false);
  trailGeos.forEach(g => g.dispose());
  if (mergedTrails) {
    const tm = new THREE.Mesh(mergedTrails, trailMat);
    tm.matrixAutoUpdate = false;
    tm.updateMatrix();
    chamber.add(tm);
  }

  // 6. RAZOR-FINE VERTICAL HANGING LIGHT STRANDS INSIDE THE OCULUS CURTAIN (screenshot1.png!)
  const strandCount = 56;
  const strandGeo = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(0.018, 9.6) as unknown as THREE.InstancedBufferGeometry);
  const sSeed = new Float32Array(strandCount * 4);
  for (let i = 0; i < strandCount; i++) {
    const a = (i / strandCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.14;
    const r = i < 32 ? (0.4 + Math.random() * 2.6) : (3.2 + Math.random() * 5.4);
    sSeed.set([Math.cos(a) * r, 5.2 + (Math.random() - 0.5) * 1.4, Math.sin(a) * r, Math.random()], i * 4);
  }
  strandGeo.setAttribute("aSeed", new THREE.InstancedBufferAttribute(sSeed, 4));
  strandGeo.instanceCount = strandCount;
  const strandMesh = new THREE.Mesh(
    strandGeo,
    new THREE.ShaderMaterial({
      uniforms: { ...u },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */`
        attribute vec4 aSeed;
        varying vec2 vUv; varying float vS;
        void main() {
          vec3 c = aSeed.xyz;
          vec3 toCam = cameraPosition - c; toCam.y = 0.0;
          vec3 right = length(toCam) > 0.001 ? normalize(cross(vec3(0.0, 1.0, 0.0), normalize(toCam))) : vec3(1.0, 0.0, 0.0);
          vec3 w = c + right * position.x + vec3(0.0, 1.0, 0.0) * position.y;
          vUv = uv; vS = aSeed.w;
          gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
        }`,
      fragmentShader: /* glsl */`${common} varying vec2 vUv; varying float vS;
        void main() {
          float x = 1.0 - abs(vUv.x * 2.0 - 1.0);
          float drop = pow(max(0.0001, 0.5 + 0.5 * sin(vUv.y * 14.0 + uTime * (1.2 + vS * 1.4) + vS * 20.0)), 16.0);
          float env = smoothstep(0.0, 0.22, vUv.y) * smoothstep(1.0, 0.78, vUv.y);
          float k = x * x * env * (0.12 + drop * 1.15) * (0.55 + uEnergy * 0.55);
          vec3 col = mix(vec3(0.06, 0.62, 1.0), vec3(0.84, 0.98, 1.0), 0.30 + drop * 0.55);
          gl_FragColor = vec4(col * k, 1.0);
        }`,
    }),
  );
  strandMesh.frustumCulled = false;
  chamber.add(strandMesh);
}

export interface DiveTunnelRig {
  group: THREE.Group;
  segments: THREE.Object3D[];
  shards: THREE.Mesh;
  portalCrown: THREE.Group;
  update(T: number, camY: number, figY: number, scroll: number, vis: number, speed: number): void;
}

/**
 * Builds the monumental Dive Cathedral Tunnel matching docs/screenshot2.png:
 *  - 14 recycled sculpted dark liquid-chrome gallery tiers with crisp 48-bay illuminated arched sapphire windows
 *  - Bold sweeping organic S-curve chrome ribs framing the outer corners
 *  - Blazing upper circular portal crown ring framed directly above the diver's pointed feet
 *  - Crisp gossamer vertical light filaments (NO milky fog washout!)
 *  - Floating razor-faceted glowing crystal diamond shards glinting in deep blue tunnel atmosphere
 *  - Radiant electric-cyan & pure-white vanishing vortex core right at the bottom center
 */
export function buildDiveCathedralTunnel(
  scene: THREE.Scene,
  u: U,
  common: string,
  noise: string,
  chromeMat: THREE.MeshStandardMaterial,
): DiveTunnelRig {
  const group = new THREE.Group();
  const segments: THREE.Object3D[] = [];

  // Crisp 48-bay illuminated Gothic arched gallery shader (BackSide only so zooming far outside NEVER shows a cylinder wall!)
  const galleryBayMat = new THREE.ShaderMaterial({
    uniforms: { ...u },
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    vertexShader: `varying vec2 vUv; varying vec3 vW; void main(){ vUv=uv; vec4 w=modelMatrix*vec4(position,1.0); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: /* glsl */`${common} varying vec2 vUv; varying vec3 vW;
      void main() {
        float bayCount = 48.0; // crisp dense Gothic arched gallery bays (exact screenshot2.png rhythm!)
        float cellX = fract(vUv.x * bayCount) - 0.5;
        float y = vUv.y; // 0 = bottom lip .. 1 = top lip
        // Sharp arched sapphire window framed by thick dark liquid-chrome vertical mullions
        float topArch = 0.84 - cellX * cellX * 1.55;
        float botArch = 0.14 + cellX * cellX * 0.55;
        float windowMask = smoothstep(botArch, botArch + 0.06, y)
                         * (1.0 - smoothstep(topArch - 0.06, topArch, y))
                         * (1.0 - smoothstep(0.22, 0.32, abs(cellX)));
        // Bright saturated core inside each arched bay
        float archCore = smoothstep(0.32, 0.0, abs(cellX)) * smoothstep(0.14, 0.72, y);
        float travel = 0.78 + 0.22 * sin(vUv.x * 12.566 - uTime * (1.4 + uMid * 2.0) + vW.y * 0.14);
        float dist = length(cameraPosition - vW);
        float distFade = exp(-dist * 0.011);
        vec3 darkMullion = vec3(0.005, 0.012, 0.028) * distFade;
        vec3 bayBlue = mix(vec3(0.02, 0.36, 0.96), vec3(0.55, 0.92, 1.0), clamp(archCore * 0.72, 0.0, 0.92));
        vec3 col = darkMullion + bayBlue * windowMask * travel * (0.82 + uEnergy * 0.65 + uBeat * 0.35) * distFade;
        float alpha = clamp(0.88 + windowMask * 0.12, 0.0, 1.0) * smoothstep(105.0, 18.0, dist);
        gl_FragColor = vec4(col, alpha);
      }`,
  });

  // Crisp glowing inner ice-cyan cornice line
  const trimMat = new THREE.ShaderMaterial({
    uniforms: { ...u },
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: /* glsl */`${common} varying vec2 vUv;
      void main() {
        float a = vUv.x * 6.2831853;
        float run = 0.72 + 0.28 * sin(a * 6.0 - uTime * (1.6 + uMid * 2.2));
        vec3 c = mix(vec3(0.06, 0.56, 1.0), vec3(0.75, 0.96, 1.0), 0.42);
        gl_FragColor = vec4(c * run * (0.75 + uEnergy * 0.6 + uBeat * 0.35), 1.0);
      }`,
  });

  // Build 3 clean, monolithic liquid-chrome gallery ring templates (NO messy protruding S-rib sticks!)
  const chromeTemplates: THREE.BufferGeometry[] = [];
  const arcadeTemplates: THREE.BufferGeometry[] = [];
  const trimTemplates: THREE.BufferGeometry[] = [];

  for (let rIdx = 0; rIdx < 3; rIdx++) {
    const R = 7.4 + rIdx * 1.15;
    const chromeParts: THREE.BufferGeometry[] = [];

    // Sleek monolithic dark liquid-chrome upper & lower sculpted cornice rings framing the arched bays
    const upperLip = new THREE.TorusGeometry(R, 0.34, 14, 80);
    upperLip.rotateX(Math.PI / 2);
    upperLip.scale(1, 0.66, 1);
    upperLip.translate(0, 0.94, 0);
    chromeParts.push(tagMeta(upperLip, rIdx * 1.1, 0));

    const lowerLip = new THREE.TorusGeometry(R + 0.28, 0.30, 12, 80);
    lowerLip.rotateX(Math.PI / 2);
    lowerLip.scale(1, 0.64, 1);
    lowerLip.translate(0, -0.94, 0);
    chromeParts.push(tagMeta(lowerLip, rIdx * 1.1 + 0.6, 0));

    const mergedTier = mergeGeometries(chromeParts, false)!;
    chromeParts.forEach(p => p.dispose());
    mergedTier.computeBoundingSphere();
    chromeTemplates.push(mergedTier);

    const arcadeGeo = new THREE.CylinderGeometry(R + 0.10, R + 0.42, 1.85, 64, 1, true);
    arcadeGeo.computeBoundingSphere();
    arcadeTemplates.push(arcadeGeo);

    const trimGeo = new THREE.TorusGeometry(R - 0.30, 0.026, 6, 96);
    trimGeo.rotateX(Math.PI / 2);
    trimGeo.translate(0, 0.90, 0);
    trimTemplates.push(trimGeo);
  }

  for (let i = 0; i < 14; i++) {
    const seg = new THREE.Group();
    const rIdx = i % 3;
    const ch = new THREE.Mesh(chromeTemplates[rIdx], chromeMat);
    ch.matrixAutoUpdate = false;
    ch.updateMatrix();
    const arc = new THREE.Mesh(arcadeTemplates[rIdx], galleryBayMat);
    arc.matrixAutoUpdate = false;
    arc.updateMatrix();
    const tr = new THREE.Mesh(trimTemplates[rIdx], trimMat);
    tr.matrixAutoUpdate = false;
    tr.updateMatrix();
    seg.add(ch, arc, tr);
    seg.visible = false;
    group.add(seg);
    segments.push(seg);
  }
  scene.add(group);

  // SPARSE, ELEGANT FLOATING CRYSTAL SHARDS (kept at perimeter so the diver & center stay serene and uncluttered)
  const SHARD_N = 22;
  const baseCrystal = new THREE.OctahedronGeometry(1, 0);
  baseCrystal.scale(0.24, 0.88, 0.10);
  const shardGeo = new THREE.InstancedBufferGeometry().copy(baseCrystal as unknown as THREE.InstancedBufferGeometry);
  baseCrystal.dispose();
  const sSeed = new Float32Array(SHARD_N * 4);
  const sRot = new Float32Array(SHARD_N * 4);
  for (let i = 0; i < SHARD_N; i++) {
    const a = (i / SHARD_N) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
    const r = 4.2 + Math.random() * 4.4;
    sSeed.set([Math.cos(a) * r, Math.random() * 64, Math.sin(a) * r, 0.18 + Math.random() * 0.34], i * 4);
    sRot.set([Math.random() * 6.28, Math.random() * 6.28, 0.45 + Math.random() * 0.6, Math.random()], i * 4);
  }
  shardGeo.setAttribute("aSeed", new THREE.InstancedBufferAttribute(sSeed, 4));
  shardGeo.setAttribute("aRot", new THREE.InstancedBufferAttribute(sRot, 4));
  shardGeo.instanceCount = SHARD_N;

  const shardVis = { value: 0 };
  const shardBase = { value: 0 };
  const shardScroll = { value: 0 };
  const shards = new THREE.Mesh(
    shardGeo,
    new THREE.ShaderMaterial({
      uniforms: { ...u, uShardVis: shardVis, uShardBase: shardBase, uShardScroll: shardScroll },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */`
        attribute vec4 aSeed; attribute vec4 aRot;
        uniform float uTime, uShardBase, uShardScroll;
        varying vec3 vN, vV, vPos; varying float vF;
        mat2 rot2(float a){ float s=sin(a), c=cos(a); return mat2(c,-s,s,c); }
        void main() {
          vec3 p = position * aSeed.w;
          vec3 n = normal;
          float rx = aRot.x + uTime * 0.45 * aRot.z;
          float ry = aRot.y + uTime * 0.35;
          p.xy = rot2(rx) * p.xy; n.xy = rot2(rx) * n.xy;
          p.xz = rot2(ry) * p.xz; n.xz = rot2(ry) * n.xz;
          float y = uShardBase + mod(aSeed.y + uShardScroll * aRot.z, 64.0) - 32.0;
          vec3 c = vec3(aSeed.x, y, aSeed.z);
          vec4 w = modelMatrix * vec4(c + p, 1.0);
          vN = normalize(mat3(modelMatrix) * n);
          vV = normalize(cameraPosition - w.xyz);
          vPos = position;
          vF = smoothstep(32.0, 16.0, abs(y - uShardBase)) * smoothstep(1.0, 2.4, distance(cameraPosition, c));
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */`${common} uniform float uShardVis; varying vec3 vN, vV, vPos; varying float vF;
        void main() {
          float ndv = clamp(abs(dot(normalize(vN), normalize(vV))), 0.0001, 1.0);
          float edge = pow(1.0 - ndv, 1.8);
          float glint = pow(ndv, 12.0) * 1.1;
          // Razor-crisp bright crystal ridge lines along octahedron facets!
          float ridge = smoothstep(0.06, 0.0, abs(vPos.x)) + smoothstep(0.06, 0.0, abs(vPos.y)) + smoothstep(0.04, 0.0, abs(vPos.z));
          vec3 col = mix(vec3(0.04, 0.48, 1.0), vec3(0.88, 0.98, 1.0), clamp(edge * 0.7 + glint + ridge * 0.45, 0.0, 1.0));
          float k = (0.16 + edge * 1.55 + glint + ridge * 0.55) * vF * uShardVis * (0.78 + uHigh * 0.75 + uBeat * 0.35);
          gl_FragColor = vec4(col * k, 1.0);
        }`,
    }),
  );
  shards.frustumCulled = false;
  shards.visible = false;
  scene.add(shards);

  // CALM DEEP VORTEX CORE ONLY (no floating ring or cylindrical tube around the diver when zoomed out!)
  const portalCrown = new THREE.Group();
  const crownVis = { value: 0 };

  // Calm atmospheric sapphire vanishing vortex core below (soft depth, zero blinding white burn!)
  const coreDisc = new THREE.Mesh(
    new THREE.CircleGeometry(10, 48),
    new THREE.ShaderMaterial({
      uniforms: { ...u, uCrownVis: crownVis },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: /* glsl */`${common}${noise} uniform float uCrownVis; varying vec2 vUv;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          if (r > 1.0) discard;
          float a = atan(p.y, p.x);
          float swirl = 0.65 + 0.35 * sin(a * 4.0 + r * 9.0 - uTime * 1.1);
          float core = exp(-r * r * 14.0) * 0.92 + exp(-r * 3.2) * 0.32 * swirl;
          vec3 col = mix(vec3(0.04, 0.42, 0.92), vec3(0.56, 0.84, 1.0), exp(-r * 4.5));
          gl_FragColor = vec4(col * core * (0.68 + uEnergy * 0.30 + uBeat * 0.16) * uCrownVis, 1.0);
        }`,
    }),
  );
  coreDisc.rotation.x = -Math.PI / 2;
  coreDisc.position.y = -20;

  portalCrown.add(coreDisc);
  portalCrown.visible = false;
  scene.add(portalCrown);

  return {
    group,
    segments,
    shards,
    portalCrown,
    update(T: number, camY: number, figY: number, scroll: number, vis: number, speed: number) {
      const active = vis > 0.01;
      group.visible = active;
      shards.visible = active;
      portalCrown.visible = active;
      shardVis.value = vis;
      crownVis.value = vis;
      if (!active) return;

      const STEP = 5.4;
      const top = Math.min(-4, Math.floor((camY + 14) / STEP) * STEP);
      segments.forEach((sg, i) => {
        const y = top - i * STEP + (scroll % STEP);
        sg.position.y = y;
        sg.rotation.y = i * 0.24 + T * 0.014 * (i % 2 ? 1 : -1);
        sg.visible = y < -2.0;
      });
      shardBase.value = camY - 2;
      shardScroll.value = scroll * 0.85 + T * (0.24 + speed * 0.04);
      // Lock upper portal crown right above the diver's pointed feet and recede smoothly as tunnel fades out!
      portalCrown.position.set(0, figY + (1 - vis) * 6.0, 0);
    },
  };
}
