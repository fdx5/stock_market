import * as THREE from "three";
import type { OceanHandle } from "./ocean";

const GLASS_Z = -6.009 * 1.27; // Front panoramic glass plane (-7.631m)
const SPRAY_CLAMP_Z = GLASS_Z - 0.14; // Keeps all exterior spray cleanly outside the glass
const WATERLINE_Y = -0.92; // True ocean.ts base water level so splashes erupt FROM & fall INTO the sea!

// Left main panoramic bay wave & right half-scale front-window wave
const LEFT_WAVE_X = -9.15;
const LEFT_WAVE_Z = -10.85;
const RIGHT_WAVE_X = 7.35;
const RIGHT_WAVE_Z = -10.65;

// Must stay in sync with ocean.ts coastProfile for exact wave-crest synchronization
function shoreZ(x: number): number {
  const westBank = THREE.MathUtils.smoothstep(-x, 11.4, 17.6);
  return -10.5 - 0.023 * x + 0.68 * Math.sin(x * 0.172 + 0.72) + 0.31 * Math.sin(x * 0.40 - 1.3) - 2.8 * westBank;
}

function oceanPhaseAt(x: number, z: number, clock: number): number {
  const dist = shoreZ(x) - z;
  const xWarpA = 0.76 * Math.sin(x * 0.16) + 0.38 * Math.sin(x * 0.36 + clock * 0.14);
  return dist * 0.60 + xWarpA + clock * 0.96 + 0.20 * Math.sin(clock * 0.38);
}

function makeRng(seed = 20261129) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// ============================================================================
// 1. LAYER A: GROUNDED VOLUMETRIC BIOLUMINESCENT SPLASH PLUME (LEFT + DISTINCT RIGHT)
// ============================================================================
// Key realism fixes:
//  - Erupts directly from the true waterline (y = -0.92..-0.35m) instead of floating in mid-air
//  - Falls cleanly back into the ocean under true water gravity (no invisible shelf hang!)
//  - Eliminates smoke-like billboard spinning; billows stretch & arc with water momentum
//  - Supports two distinct wave shapes: broad sweeping left crest + half-scale oblique curling right wave
type WaveProfile = {
  scale: number; // 1.0 = left main, 0.50 = right half-scale
  widthMul: number; // horizontal footprint width
  skewX: number; // directional breaking lean (+ right on left wave, - left curling whip on right wave)
  asymmetry: number; // shape asymmetry between left/right shoulders
};

type Billow = {
  active: boolean;
  role: number; // 0 = dense white core, 1 = churning foam plume, 2 = translucent cyan outer mist
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  size0: number;
  size1: number;
  aspect: number;
  rot: number;
  rotVel: number;
  seed: number;
  coreHeat: number;
};

function buildBioluminescentPlume(
  scene: THREE.Scene,
  oceanRes: OceanHandle["resources"],
  mobile: boolean,
) {
  const count = mobile ? 280 : 540;
  const rng = makeRng(88421);
  const billows: Billow[] = Array.from({ length: count }, () => ({
    active: false,
    role: 1,
    x: 0, y: -30, z: -30,
    vx: 0, vy: 0, vz: 0,
    age: 0, life: 1,
    size0: 1, size1: 1.8,
    aspect: 1.0,
    rot: 0, rotVel: 0,
    seed: rng(),
    coreHeat: 0.5,
  }));

  const quad = new THREE.PlaneGeometry(1, 1);
  const aPosSize = new Float32Array(count * 4);
  const aMeta = new Float32Array(count * 4); // alpha, rot, seed, coreHeat
  const aRoleAge = new Float32Array(count * 3); // role, ageNorm, aspect

  const posSizeAttr = new THREE.InstancedBufferAttribute(aPosSize, 4);
  const metaAttr = new THREE.InstancedBufferAttribute(aMeta, 4);
  const roleAgeAttr = new THREE.InstancedBufferAttribute(aRoleAge, 3);
  posSizeAttr.setUsage(THREE.DynamicDrawUsage);
  metaAttr.setUsage(THREE.DynamicDrawUsage);
  roleAgeAttr.setUsage(THREE.DynamicDrawUsage);

  const instGeo = new THREE.InstancedBufferGeometry();
  instGeo.index = quad.index;
  instGeo.attributes.position = quad.attributes.position;
  instGeo.attributes.uv = quad.attributes.uv;
  instGeo.setAttribute("aPosSize", posSizeAttr);
  instGeo.setAttribute("aMeta", metaAttr);
  instGeo.setAttribute("aRoleAge", roleAgeAttr);
  instGeo.instanceCount = count;
  quad.dispose();

  const uniforms = {
    uClock: { value: 0 },
    uField: { value: oceanRes.field },
    uWhitewater: { value: oceanRes.whitewater },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: `
      attribute vec4 aPosSize;
      attribute vec4 aMeta;
      attribute vec3 aRoleAge;
      varying vec2 vUv;
      varying float vAlpha, vSeed, vCoreHeat, vRole, vAgeNorm, vWaterFade;

      void main() {
        float alpha = aMeta.x;
        if (alpha <= 0.004) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          vAlpha = 0.0;
          return;
        }
        vec3 center = aPosSize.xyz;
        float size = aPosSize.w;
        float rot = aMeta.y;
        float aspect = aRoleAge.z;

        vec3 toCam = normalize(((cameraPosition + vec3(0., SEA_DROP, SEA_PUSH)) / SEA_SCALE) - center);
        vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCam));
        vec3 up = cross(toCam, right);

        float cr = cos(rot), sr = sin(rot);
        vec2 scaled = vec2(position.x * aspect, position.y);
        vec2 p = vec2(scaled.x * cr - scaled.y * sr, scaled.x * sr + scaled.y * cr);
        vec3 wp = center + right * (p.x * size) + up * (p.y * size);

        vUv = uv;
        vAlpha = alpha;
        vSeed = aMeta.z;
        vCoreHeat = aMeta.w;
        vRole = aRoleAge.x;
        vAgeNorm = aRoleAge.y;
        // Soft seamless blend right into the ocean surface (y = -1.05 .. -0.55) so there is zero hard bottom seam!
        vWaterFade = smoothstep(-1.12, -0.42, wp.y);
        gl_Position = projectionMatrix * viewMatrix * vec4(wp * SEA_SCALE - vec3(0., SEA_DROP, SEA_PUSH), 1.0);
      }
    `,
    fragmentShader: `
      uniform float uClock;
      uniform sampler2D uField, uWhitewater;
      varying vec2 vUv;
      varying float vAlpha, vSeed, vCoreHeat, vRole, vAgeNorm, vWaterFade;

      float foamFrame(vec2 coord, float frame) {
        vec2 cell = vec2(mod(frame, 8.0), floor(frame / 8.0));
        vec2 inner = vec2(0.03, 0.04) + clamp(coord, 0.0, 1.0) * vec2(0.94, 0.92);
        return texture2D(uWhitewater, vec2((cell.x + inner.x) / 8.0, 1.0 - (cell.y + inner.y) / 6.0)).r;
      }

      void main() {
        if (vAlpha <= 0.004 || vWaterFade <= 0.004) discard;

        vec2 c = vUv - 0.5;
        float r = length(c);
        if (r > 0.495) discard;

        float scaleVar = 0.85 + fract(vSeed * 13.7) * 0.55;
        // Advect foam texture gently upward then downward with splash lifecycle (water flow, not static stamp!)
        float flowShift = -vAgeNorm * 0.58 + vAgeNorm * vAgeNorm * 0.36;
        vec2 flowA = vUv * (0.95 * scaleVar) + vec2(vSeed * 3.1, flowShift + vSeed * 1.7);
        vec4 warp = texture2D(uField, flowA);
        vec2 wUv = vUv + (warp.rg - 0.5) * 0.40;
        vec4 detailA = texture2D(uField, wUv * (1.65 * scaleVar) + vec2(vSeed * 2.3, flowShift * 1.3));
        vec4 detailB = texture2D(uField, wUv * 3.40 - vec2(vSeed * 1.9, vAgeNorm * 0.92));

        float fIdx = mod(uClock * 10.5 + vSeed * 48.0, 48.0);
        float filmed = mix(
          foamFrame(fract(wUv * (0.84 + 0.28 * fract(vSeed * 7.3)) + vec2(vSeed * 0.7, 0.0)), floor(fIdx)),
          foamFrame(fract(wUv * (0.84 + 0.28 * fract(vSeed * 7.3)) + vec2(vSeed * 0.7, 0.0)), mod(floor(fIdx) + 1.0, 48.0)),
          fract(fIdx)
        );

        float edgePerturb = (warp.b - 0.5) * 0.30 + (detailA.b - 0.5) * 0.16;
        float radialMask = 1.0 - smoothstep(0.03, 0.48, r + edgePerturb);
        float cloudDensity = radialMask * radialMask;
        float foamTexture = smoothstep(0.16, 0.86, filmed * 0.48 + detailA.a * 0.30 + detailB.a * 0.24 + warp.b * 0.20);

        float billowMask = vRole > 1.5
          ? cloudDensity * (0.38 + 0.62 * warp.b)
          : cloudDensity * (0.28 + 0.82 * foamTexture);

        float ageErode = mix(0.06, 0.48, smoothstep(0.36, 0.96, vAgeNorm));
        float shapeAlpha = smoothstep(ageErode, ageErode + 0.46, billowMask);
        if (shapeAlpha < 0.01) discard;

        // Dense white aerated foam concentrated at the center heart -> pure translucent cyan toward the edges!
        float innerWeight = clamp(pow(max(0.0, 1.0 - r * 1.85), 1.25) * 0.62 + foamTexture * 0.38, 0.0, 1.0);
        float heat = clamp(vCoreHeat * (0.42 + 0.78 * innerWeight) * (1.0 - vAgeNorm * 0.34), 0.0, 1.32);

        vec3 deepOceanCyan  = vec3(0.008, 0.24, 0.52);
        vec3 electricCyan   = vec3(0.03, 0.82, 1.32);
        vec3 denseWhiteCore = vec3(1.54, 2.06, 2.32);

        vec3 col = mix(deepOceanCyan, electricCyan, smoothstep(0.06, 0.54, heat + detailA.b * 0.14));
        col = mix(col, denseWhiteCore, smoothstep(0.44, 1.02, heat));
        col *= (0.76 + 0.32 * foamTexture + 0.14 * detailB.b);

        float centerDensityBoost = mix(0.40, 1.20, smoothstep(0.14, 0.96, heat));
        float opacityScale = (vRole < 0.5 ? 0.48 : (vRole < 1.5 ? 0.36 : 0.18)) * centerDensityBoost;
        float finalA = clamp(vAlpha * shapeAlpha * opacityScale * vWaterFade, 0.0, 0.86);
        gl_FragColor = vec4(col, finalA);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const mesh = new THREE.Mesh(instGeo, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -3;
  scene.add(mesh);

  let cursor = 0;
  const alloc = (): Billow => {
    for (let k = 0; k < 28; k++) {
      const idx = (cursor + k) % count;
      if (!billows[idx].active) {
        cursor = (idx + 1) % count;
        return billows[idx];
      }
    }
    const b = billows[cursor];
    cursor = (cursor + 1) % count;
    return b;
  };

  type StaggeredPlume = {
    originX: number;
    originZ: number;
    strength: number;
    profile: WaveProfile;
    elapsed: number;
    duration: number;
    emitted: number;
    total: number;
  };
  const queue: StaggeredPlume[] = [];

  function spawnBillow(
    originX: number,
    originZ: number,
    strength: number,
    profile: WaveProfile,
    progress: number,
  ) {
    const b = alloc();
    const r = rng();
    const role = r < 0.32 ? 0 : (r < 0.78 ? 1 : 2);
    b.active = true;
    b.role = role;

    const sc = profile.scale;
    // Skewed asymmetric horizontal distribution so right wave has a distinctly different curling shape!
    const rawGauss = (rng() + rng() + rng() - 1.5);
    const skewed = rawGauss + profile.asymmetry * (rawGauss * rawGauss - 0.35);
    const gaussX = skewed * profile.widthMul;
    const centerBias = Math.exp(-rawGauss * rawGauss * 0.85);
    // Asymmetric peak envelope (left wave: broad tall center; right wave: sharp oblique curling lip!)
    const leanBoost = Math.max(0, 1.0 + Math.sign(profile.skewX) * rawGauss * 0.28);
    const heightEnvelope = (0.48 + 0.56 * centerBias) * (0.85 + 0.22 * leanBoost);

    // Spawn directly AT the true ocean waterline (-0.92 .. -0.25m) so water erupts OUT OF THE SEA!
    b.x = originX + gaussX * (role === 0 ? 0.82 : 1.08) + (rng() - 0.5) * 0.75 * sc;
    b.y = WATERLINE_Y + (role === 0 ? (0.05 + rng() * 0.45) : (0.15 + rng() * 0.62)) * (0.65 + 0.35 * sc);
    b.z = originZ + (rng() - 0.44) * 1.25 * sc;

    // Velocity scales cleanly with sqrt(scale) for true physical half-height Froude scaling!
    const vScale = Math.sqrt(sc);
    const phaseBoost = 1.14 - 0.44 * progress;
    if (role === 0) {
      b.vx = gaussX * 0.30 + profile.skewX * 0.65 + (rng() - 0.5) * 0.65 * sc;
      b.vy = (5.0 + rng() * 3.1) * vScale * strength * phaseBoost;
      b.vz = (0.75 + rng() * 1.35) * vScale * strength;
      b.size0 = (1.10 + rng() * 0.68) * (0.55 + 0.45 * sc) * (0.76 + 0.28 * strength);
      b.size1 = b.size0 * (1.38 + rng() * 0.34);
      b.aspect = 0.92 + rng() * 0.36;
      b.life = (1.32 + rng() * 0.58) * (0.72 + 0.28 * sc);
      b.coreHeat = (0.48 + 0.72 * centerBias) * (0.86 + rng() * 0.24);
    } else if (role === 1) {
      b.vx = gaussX * (0.42 + rng() * 0.22) + profile.skewX * 1.35;
      b.vy = (6.6 + rng() * 4.4) * vScale * heightEnvelope * (0.62 + 0.42 * strength) * phaseBoost;
      b.vz = (1.05 + rng() * 1.65) * vScale * strength;
      b.size0 = (0.82 + rng() * 0.70) * (0.52 + 0.48 * sc) * (0.74 + 0.32 * strength);
      b.size1 = b.size0 * (1.46 + rng() * 0.38);
      b.aspect = profile.scale < 0.75 ? (1.05 + rng() * 0.52) : (0.78 + rng() * 0.46);
      b.life = (1.42 + rng() * 0.68) * (0.72 + 0.28 * sc);
      b.coreHeat = (0.14 + 0.82 * centerBias) * (0.74 + rng() * 0.36);
    } else {
      b.vx = gaussX * 0.55 + profile.skewX * 1.65 + (rng() - 0.45) * 0.95 * sc;
      b.vy = (5.0 + rng() * 3.6) * vScale * heightEnvelope * (0.60 + 0.42 * strength);
      b.vz = (0.80 + rng() * 1.35) * vScale * strength;
      b.size0 = (1.30 + rng() * 0.82) * (0.54 + 0.46 * sc) * (0.76 + 0.28 * strength);
      b.size1 = b.size0 * (1.60 + rng() * 0.42);
      b.aspect = 0.88 + rng() * 0.40;
      b.life = (1.72 + rng() * 0.80) * (0.72 + 0.28 * sc);
      b.coreHeat = 0.08 + 0.36 * centerBias;
    }

    b.age = 0;
    // Near-zero smoke spin: orient naturally along lean angle with very subtle liquid roll!
    b.rot = (rng() - 0.5) * 1.2 - profile.skewX * 0.28;
    b.rotVel = (rng() - 0.5) * 0.16;
    b.seed = rng();
  }

  return {
    mesh,
    trigger(originX: number, originZ: number, strength: number, profile: WaveProfile) {
      const total = Math.round((mobile ? 92 : 172) * (0.68 + 0.38 * strength) * (0.35 + 0.65 * profile.scale));
      queue.push({
        originX,
        originZ,
        strength,
        profile,
        elapsed: 0,
        duration: (0.46 + strength * 0.16) * (0.76 + 0.24 * profile.scale),
        emitted: 0,
        total,
      });
      const instant = Math.round(total * 0.32);
      for (let i = 0; i < instant; i++) spawnBillow(originX, originZ, strength, profile, 0);
      queue[queue.length - 1].emitted = instant;
    },
    update(clock: number, dt: number) {
      uniforms.uClock.value = clock;

      for (let q = queue.length - 1; q >= 0; q--) {
        const w = queue[q];
        w.elapsed += dt;
        const progress = Math.min(1, w.elapsed / w.duration);
        const target = Math.floor(w.total * progress);
        while (w.emitted < target) {
          spawnBillow(w.originX, w.originZ, w.strength, w.profile, progress);
          w.emitted++;
        }
        if (w.elapsed >= w.duration) queue.splice(q, 1);
      }

      for (let i = 0; i < count; i++) {
        const b = billows[i];
        if (!b.active) {
          aMeta[i * 4] = 0;
          continue;
        }
        b.age += dt;
        // Let water splash fall cleanly BACK BELOW THE WATERLINE (y < -1.35) instead of hanging in mid-air!
        if (b.age >= b.life || (b.age > 0.35 && b.y < -1.45)) {
          b.active = false;
          aMeta[i * 4] = 0;
          continue;
        }

        // Authentic heavy ocean water gravity (9.2 m/s² on main plume!) -> real liquid ballistic arc!
        const drag = Math.exp(-(b.role === 2 ? 1.05 : 0.72) * dt);
        const gravity = b.role === 2 ? 4.4 : (b.role === 0 ? 7.6 : 9.2);
        b.vx *= drag;
        b.vz *= drag;
        b.vy = b.vy * drag - gravity * dt;

        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.z = Math.min(SPRAY_CLAMP_Z - 0.22, b.z + b.vz * dt);
        b.rot += b.rotVel * dt;

        const t = b.age / b.life;
        const fade = THREE.MathUtils.smoothstep(t, 0, 0.09) * (1 - THREE.MathUtils.smoothstep(t, 0.38, 1.0));
        // Expands quickly during splash burst, then holds shape while crashing down under gravity
        const expandCurve = Math.pow(Math.min(1, t * 1.75), 0.52);
        const size = THREE.MathUtils.lerp(b.size0, b.size1, expandCurve);

        const idx4 = i * 4;
        aPosSize[idx4] = b.x;
        aPosSize[idx4 + 1] = b.y;
        aPosSize[idx4 + 2] = b.z;
        aPosSize[idx4 + 3] = size;

        aMeta[idx4] = fade;
        aMeta[idx4 + 1] = b.rot;
        aMeta[idx4 + 2] = b.seed;
        aMeta[idx4 + 3] = b.coreHeat;

        const idx3 = i * 3;
        aRoleAge[idx3] = b.role;
        aRoleAge[idx3 + 1] = t;
        aRoleAge[idx3 + 2] = b.aspect;
      }

      posSizeAttr.needsUpdate = true;
      metaAttr.needsUpdate = true;
      roleAgeAttr.needsUpdate = true;
    },
    dispose() {
      scene.remove(mesh);
      instGeo.dispose();
      material.dispose();
    },
  };
}

// ============================================================================
// 2. LAYER B: RESTRAINED FINE SPARKLING WATER DROPLETS (LEFT + HALF-SCALE RIGHT)
// ============================================================================
type SprayDrop = {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  size: number;
  drag: number;
  seed: number;
  glow: number;
};

function buildRadialSpray(
  scene: THREE.Scene,
  oceanRes: OceanHandle["resources"],
  mobile: boolean,
) {
  const count = mobile ? 550 : 1250;
  const rng = makeRng(44119);
  const drops: SprayDrop[] = Array.from({ length: count }, () => ({
    active: false,
    x: 0, y: -30, z: -30,
    vx: 0, vy: 0, vz: 0,
    age: 0, life: 1, size: 0.02, drag: 0.55, seed: rng(), glow: 1,
  }));

  const quad = new THREE.PlaneGeometry(1, 1);
  const aPosSize = new Float32Array(count * 4);
  const aVelAlpha = new Float32Array(count * 4);
  const aMeta = new Float32Array(count * 2);

  const posSizeAttr = new THREE.InstancedBufferAttribute(aPosSize, 4);
  const velAlphaAttr = new THREE.InstancedBufferAttribute(aVelAlpha, 4);
  const metaAttr = new THREE.InstancedBufferAttribute(aMeta, 2);
  posSizeAttr.setUsage(THREE.DynamicDrawUsage);
  velAlphaAttr.setUsage(THREE.DynamicDrawUsage);

  const instGeo = new THREE.InstancedBufferGeometry();
  instGeo.index = quad.index;
  instGeo.attributes.position = quad.attributes.position;
  instGeo.attributes.uv = quad.attributes.uv;
  instGeo.setAttribute("aPosSize", posSizeAttr);
  instGeo.setAttribute("aVelAlpha", velAlphaAttr);
  instGeo.setAttribute("aMeta", metaAttr);
  instGeo.instanceCount = count;
  quad.dispose();

  const material = new THREE.ShaderMaterial({
    uniforms: { uField: { value: oceanRes.field } },
    transparent: true,
    depthWrite: false,
    vertexShader: `
      attribute vec4 aPosSize;
      attribute vec4 aVelAlpha;
      attribute vec2 aMeta;
      varying vec2 vUv;
      varying float vAlpha, vSeed, vGlow;

      void main() {
        float alpha = aVelAlpha.w;
        if (alpha <= 0.005) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          vAlpha = 0.0;
          return;
        }
        vec3 center = aPosSize.xyz;
        float size = aPosSize.w;
        vec3 vel = aVelAlpha.xyz;
        float speed = length(vel);

        vec3 toCam = normalize(((cameraPosition + vec3(0., SEA_DROP, SEA_PUSH)) / SEA_SCALE) - center);
        vec3 velDir = speed > 0.25 ? (vel / speed) : vec3(0.0, 1.0, 0.0);
        vec3 axisY = velDir - toCam * dot(velDir, toCam);
        float projLen = length(axisY);
        if (projLen < 0.05) {
          axisY = normalize(cross(toCam, vec3(1.0, 0.0, 0.0)));
        } else {
          axisY /= projLen;
        }
        vec3 axisX = normalize(cross(axisY, toCam));

        float stretch = 1.0 + clamp(speed * 0.13, 0.0, 1.25) * clamp(projLen * 1.2, 0.2, 1.0);
        vec3 wp = center + axisX * (position.x * size) + axisY * (position.y * size * stretch);

        vUv = uv;
        vAlpha = alpha;
        vSeed = aMeta.x;
        vGlow = aMeta.y;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp * SEA_SCALE - vec3(0., SEA_DROP, SEA_PUSH), 1.0);
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      varying float vAlpha, vSeed, vGlow;

      void main() {
        if (vAlpha <= 0.005) discard;
        vec2 c = vUv - vec2(0.5, 0.52);
        float r = length(c);
        if (r > 0.48) discard;

        float core = exp(-r * r * 18.0);
        float edge = 1.0 - smoothstep(0.18, 0.47, r);
        float glint = exp(-32.0 * length(vUv - vec2(0.42, 0.60)));

        vec3 cyanTint = vec3(0.12, 0.92, 1.38);
        vec3 hotWhite = vec3(0.98, 1.62, 1.98);
        vec3 col = mix(cyanTint, hotWhite, clamp(core * 0.48 + glint * 0.65 + (vGlow - 0.5) * 0.30, 0.0, 1.0));

        float outA = vAlpha * edge * (0.28 + 0.56 * core + 0.26 * glint);
        if (outA < 0.015) discard;
        gl_FragColor = vec4(col, clamp(outA, 0.0, 0.72));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const mesh = new THREE.Mesh(instGeo, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -2;
  scene.add(mesh);

  let cursor = 0;
  const alloc = (): SprayDrop => {
    for (let k = 0; k < 24; k++) {
      const idx = (cursor + k) % count;
      if (!drops[idx].active) {
        cursor = (idx + 1) % count;
        return drops[idx];
      }
    }
    const p = drops[cursor];
    cursor = (cursor + 1) % count;
    return p;
  };

  type SprayQueue = {
    originX: number;
    originZ: number;
    strength: number;
    profile: WaveProfile;
    elapsed: number;
    duration: number;
    accum: number;
  };
  const queue: SprayQueue[] = [];

  function emitOne(
    originX: number,
    originZ: number,
    strength: number,
    profile: WaveProfile,
    progress: number,
  ) {
    const p = alloc();
    p.active = true;
    const sc = profile.scale;
    const vScale = Math.sqrt(sc);

    const fanAngle = (rng() - 0.48) * Math.PI * 0.40;
    const radiusBias = (0.25 + rng() * 1.05) * sc;
    const surfaceSpanX = (rng() + rng() - 1.0) * 1.85 * sc;
    p.x = originX + surfaceSpanX + Math.sin(fanAngle) * radiusBias;
    p.y = WATERLINE_Y + (0.45 + rng() * 0.95) * (0.65 + 0.35 * sc);
    p.z = originZ + (rng() - 0.45) * 1.15 * sc;

    const phaseBoost = 1.12 - 0.44 * progress;
    const speed = (6.4 + Math.pow(rng(), 0.76) * 4.6) * vScale * (0.60 + 0.44 * strength) * phaseBoost;
    p.vx = Math.sin(fanAngle) * speed * (0.38 + rng() * 0.28) + profile.skewX * 0.85;
    p.vy = Math.cos(fanAngle * 0.76) * speed * (0.88 + rng() * 0.26);
    p.vz = (0.55 + rng() * 1.55) * vScale * (0.55 + 0.44 * strength);

    p.age = 0;
    p.life = (0.82 + rng() * 0.85) * (0.76 + 0.24 * sc);
    p.size = (0.011 + Math.pow(rng(), 2.0) * 0.026) * (0.78 + 0.22 * sc);
    p.drag = 0.56 + rng() * 0.36;
    p.seed = rng();
    const dropCenter = Math.exp(-surfaceSpanX * surfaceSpanX * 0.28 - fanAngle * fanAngle * 1.4);
    p.glow = 0.16 + 0.76 * dropCenter + rng() * 0.22;
  }

  return {
    mesh,
    trigger(originX: number, originZ: number, strength: number, profile: WaveProfile) {
      queue.push({
        originX,
        originZ,
        strength,
        profile,
        elapsed: 0,
        duration: (0.40 + strength * 0.16) * (0.78 + 0.22 * profile.scale),
        accum: 0,
      });
      const instant = Math.round((mobile ? 38 : 80) * strength * (0.38 + 0.62 * profile.scale));
      for (let i = 0; i < instant; i++) emitOne(originX, originZ, strength, profile, 0);
    },
    update(dt: number) {
      for (let q = queue.length - 1; q >= 0; q--) {
        const w = queue[q];
        w.elapsed += dt;
        const progress = Math.min(1, w.elapsed / w.duration);
        const rate = (mobile ? 280 : 620) * w.strength * (0.38 + 0.62 * w.profile.scale) * (1.0 - progress * 0.56);
        w.accum += rate * dt;
        const toEmit = Math.floor(w.accum);
        w.accum -= toEmit;
        for (let i = 0; i < toEmit; i++) emitOne(w.originX, w.originZ, w.strength, w.profile, progress);
        if (w.elapsed >= w.duration) queue.splice(q, 1);
      }

      const gravity = 9.5;
      for (let i = 0; i < count; i++) {
        const p = drops[i];
        if (!p.active) {
          aVelAlpha[i * 4 + 3] = 0;
          continue;
        }
        p.age += dt;
        if (p.age >= p.life || p.y < -1.1) {
          p.active = false;
          aVelAlpha[i * 4 + 3] = 0;
          continue;
        }

        const drag = Math.exp(-p.drag * dt);
        p.vx *= drag;
        p.vz *= drag;
        p.vy = p.vy * drag - gravity * dt;

        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z = Math.min(SPRAY_CLAMP_Z, p.z + p.vz * dt);

        const t = p.age / p.life;
        const fade = THREE.MathUtils.smoothstep(t, 0, 0.06) * (1 - THREE.MathUtils.smoothstep(t, 0.46, 1.0));
        const idx4 = i * 4;
        aPosSize[idx4] = p.x;
        aPosSize[idx4 + 1] = p.y;
        aPosSize[idx4 + 2] = p.z;
        aPosSize[idx4 + 3] = p.size * (1 - t * 0.25);

        aVelAlpha[idx4] = p.vx;
        aVelAlpha[idx4 + 1] = p.vy;
        aVelAlpha[idx4 + 2] = p.vz;
        aVelAlpha[idx4 + 3] = fade * 0.64;

        aMeta[i * 2] = p.seed;
        aMeta[i * 2 + 1] = p.glow;
      }

      posSizeAttr.needsUpdate = true;
      velAlphaAttr.needsUpdate = true;
      metaAttr.needsUpdate = true;
    },
    dispose() {
      scene.remove(mesh);
      instGeo.dispose();
      material.dispose();
    },
  };
}

// ============================================================================
// 3. LAYER C: DYNAMIC BIOLUMINESCENT CYAN LIGHT SPILL (LEFT MAIN + RIGHT HALF-SCALE)
// ============================================================================
function buildBioAmbientLight(scene: THREE.Scene) {
  const leftFloorSpill = new THREE.PointLight(0x16dcff, 4.2, 22, 1.6);
  leftFloorSpill.position.set(-8.6, 2.4, -6.2);
  scene.add(leftFloorSpill);

  const leftUpperSpill = new THREE.PointLight(0x28e4ff, 1.9, 24, 1.65);
  leftUpperSpill.position.set(-8.4, 7.4, -5.0);
  scene.add(leftUpperSpill);

  const rightFloorSpill = new THREE.PointLight(0x16dcff, 1.8, 19, 1.65);
  rightFloorSpill.position.set(7.4, 1.9, -6.2);
  scene.add(rightFloorSpill);

  return {
    update(elapsed: number, leftEnergy: number, rightEnergy: number) {
      const shimmerL = 0.88 + 0.12 * Math.sin(elapsed * 2.8) + 0.08 * Math.cos(elapsed * 4.5);
      const shimmerR = 0.88 + 0.12 * Math.sin(elapsed * 2.5 + 1.7) + 0.08 * Math.cos(elapsed * 4.1 + 0.9);
      leftFloorSpill.intensity = (3.6 + leftEnergy * 14.5) * shimmerL;
      leftUpperSpill.intensity = (1.5 + leftEnergy * 8.5) * shimmerL;
      rightFloorSpill.intensity = (1.5 + rightEnergy * 7.0) * shimmerR;
    },
    dispose() {
      scene.remove(leftFloorSpill);
      scene.remove(leftUpperSpill);
      scene.remove(rightFloorSpill);
    },
  };
}

// ============================================================================
// 4. ORCHESTRATOR: SYNCHRONIZED LEFT (MAIN) + RIGHT (HALF-SCALE, DISTINCT SHAPE) WAVES
// ============================================================================
const LEFT_PROFILE: WaveProfile = {
  scale: 1.0,
  widthMul: 2.85,
  skewX: 0.32, // gentle eastward drift along the wide sweeping bay crest
  asymmetry: 0.12,
};

const RIGHT_PROFILE: WaveProfile = {
  scale: 0.50, // half the scale of the left wave
  widthMul: 1.65, // more compact curling whip footprint
  skewX: -0.95, // distinct oblique leftward curling lip whipping back toward center!
  asymmetry: -0.34,
};

export function buildBreakwaterSplash(
  scene: THREE.Scene,
  oceanRes: OceanHandle["resources"],
  mobile: boolean,
) {
  const rng = makeRng(20261130);
  const plume = buildBioluminescentPlume(scene, oceanRes, mobile);
  const spray = buildRadialSpray(scene, oceanRes, mobile);
  const bioLight = buildBioAmbientLight(scene);

  let prevLeftCycle = -1;
  let prevRightCycle = -1;
  let leftIndex = 0;
  let rightIndex = 0;
  let introLeftFired = false;
  let introRightFired = false;
  let leftEnergy = 0;
  let rightEnergy = 0;

  function fireLeftWave(strength: number) {
    const ox = LEFT_WAVE_X + (rng() - 0.45) * 1.4;
    const oz = LEFT_WAVE_Z + (rng() - 0.5) * 0.6;
    plume.trigger(ox, oz, strength, LEFT_PROFILE);
    spray.trigger(ox, oz, strength, LEFT_PROFILE);
    leftEnergy = Math.min(1.18, Math.max(leftEnergy, strength));
  }

  function fireRightWave(strength: number) {
    const ox = RIGHT_WAVE_X + (rng() - 0.5) * 1.0;
    const oz = RIGHT_WAVE_Z + (rng() - 0.5) * 0.5;
    plume.trigger(ox, oz, strength, RIGHT_PROFILE);
    spray.trigger(ox, oz, strength, RIGHT_PROFILE);
    rightEnergy = Math.min(0.85, Math.max(rightEnergy, strength * 0.65));
  }

  return {
    update(elapsed: number, dt: number) {
      if (dt <= 0) return;

      if (!introLeftFired && elapsed >= 1.3) {
        introLeftFired = true;
        fireLeftWave(1.02);
      }
      if (!introRightFired && elapsed >= 2.7) {
        introRightFired = true;
        fireRightWave(0.94);
      }

      // Left wave synced to left ocean crest
      const leftPhase = oceanPhaseAt(LEFT_WAVE_X, LEFT_WAVE_Z, elapsed);
      const leftCycle = Math.floor((leftPhase + Math.PI * 0.12) / (Math.PI * 2));
      if (prevLeftCycle >= 0 && leftCycle > prevLeftCycle && elapsed > 3.2) {
        leftIndex++;
        const isToweringPeak = leftIndex % 2 === 1;
        fireLeftWave(isToweringPeak ? (0.94 + rng() * 0.16) : (0.64 + rng() * 0.18));
      }
      prevLeftCycle = leftCycle;

      // Right half-scale wave synced to right ocean crest with natural offset rhythm
      const rightPhase = oceanPhaseAt(RIGHT_WAVE_X, RIGHT_WAVE_Z, elapsed);
      const rightCycle = Math.floor((rightPhase + Math.PI * 0.52) / (Math.PI * 2));
      if (prevRightCycle >= 0 && rightCycle > prevRightCycle && elapsed > 4.2) {
        rightIndex++;
        const isStrong = rightIndex % 2 === 1;
        fireRightWave(isStrong ? (0.92 + rng() * 0.16) : (0.66 + rng() * 0.16));
      }
      prevRightCycle = rightCycle;

      leftEnergy = Math.max(0, leftEnergy - dt * 0.50);
      rightEnergy = Math.max(0, rightEnergy - dt * 0.52);

      bioLight.update(elapsed, leftEnergy, rightEnergy);
      plume.update(elapsed, dt);
      spray.update(dt);
    },
    dispose() {
      plume.dispose();
      spray.dispose();
      bioLight.dispose();
    },
  };
}
