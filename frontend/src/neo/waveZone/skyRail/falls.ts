import * as THREE from "three";
import { airGlsl, airUniforms } from "./air";
import { fetchRail, type Land } from "./land";
import { landLightGlsl } from "./terrain";

/** Photorealistic Multi-Curtain Waterfalls, Churning Plunge Pools & Volumetric Mist Plumes:
 *  Every fall uses gravity-accelerated layered liquid curtains with micro-normal specular glints,
 *  translucent glacial aqua-teal subsurface scatter, boiling horizontal plunge-pool splash rings,
 *  and multi-tiered backlit mist plumes rising from cliff ledges and sea impact zones. */
type Run = { width: number; points: THREE.Vector3[]; out: number; sheets: number; mist: number };
const gravity = 9.8;

/** The monumental Great Fall amphitheater at the head of the fjord + residence infinity spill. */
function great(land: Land): Run[] {
  const ax = -1046, az = -1004, ux = .8, uz = -.6, runs: Run[] = [];
  // 6-chute amphitheater cascade (monumental central curtain + flanking twin falls + veil ribbons)
  const chutes = [
    [0, 82, 22, 6.2, 5, 34],
    [-18, 84, 9.5, 4.8, 3, 14],
    [19, 86, 10.5, 5.1, 3, 16],
    [-33, 89, 6.0, 4.1, 3, 10],
    [35, 90, 5.5, 3.8, 3, 10],
    [7, 83, 7.5, 5.4, 3, 12],
  ] as const;
  for (const [side, back, width, speed, sheets, mist] of chutes) {
    const x0 = ax - ux * back + uz * side, z0 = az - uz * back - ux * side;
    let top = 0;
    for (let b = -14; b <= 8; b += 2) top = Math.max(top, Math.min(182, land.heightAt(x0 - ux * b, z0 - uz * b)));
    if (top < 55) continue;
    const points: THREE.Vector3[] = [];
    for (let b = 28; b > 0; b -= 6) {
      points.push(new THREE.Vector3(x0 - ux * b, Math.max(top + b * .18, land.heightAt(x0 - ux * b, z0 - uz * b) + .6), z0 - uz * b));
    }
    for (let t = 0; ; t += .20) {
      const y = top + .8 - .5 * gravity * t * t, d = 4.6 + speed * t;
      points.push(new THREE.Vector3(x0 + ux * d, Math.max(y, 0), z0 + uz * d));
      if (y <= 0) break;
    }
    runs.push({ width, points, out: 0, sheets, mist });
  }
  // Residence infinity terrace waterfall spilling dramatically into the sea
  runs.push({
    width: 18,
    points: Array.from({ length: 12 }, (_, i) => new THREE.Vector3(0, Math.max(0, 14.72 - .5 * gravity * (i * .16) ** 2), -11.95 - i * .16 * 2.4)),
    out: 0, sheets: 3, mist: 10,
  });
  return runs;
}

export function sheetGeometry(runs: Run[]) {
  const position: number[] = [], data: number[] = [], extra: number[] = [], index: number[] = [];
  const columns = 10, up = new THREE.Vector3(0, 1, 0), flow = new THREE.Vector3(), side = new THREE.Vector3(), front = new THREE.Vector3(), v = new THREE.Vector3();
  runs.forEach((run, r) => {
    const curve = new THREE.CatmullRomCurve3(run.points, false, "centripetal");
    const rows = Math.min(68, Math.max(12, Math.round(curve.getLength() / 2.8)));
    const pts = curve.getSpacedPoints(rows), head = run.points[0].y, drop = Math.max(1, head - pts[rows].y);
    flow.copy(pts[rows]).sub(pts[0]).setY(0); if (flow.lengthSq() < .01) flow.set(0, 0, 1); flow.normalize();
    side.crossVectors(up, flow).normalize();
    for (let s = 0; s < run.sheets; s++) {
      let time = 0; const start = position.length / 3;
      const sf = s / Math.max(1, run.sheets - 1);
      for (let i = 0; i <= rows; i++) {
        if (i) {
          const l = pts[i].distanceTo(pts[i - 1]);
          const speed = Math.min(36, 3.2 + Math.sqrt(2 * gravity * Math.max(0, head - pts[i].y)) * .84);
          time += l / speed;
        }
        const f = (head - pts[i].y) / drop, a = pts[Math.max(0, i - 1)], b = pts[Math.min(rows, i + 1)];
        v.copy(b).sub(a).normalize(); front.crossVectors(v, side).normalize();
        if (front.dot(flow) < 0 && Math.abs(front.y) < .9) front.negate();
        if (front.y < -.2) front.negate();
        // Volumetric widening & slight outward spray billow on outer veil sheets
        const w = run.width * (.86 + .62 * f + s * .14);
        for (let c = 0; c <= columns; c++) {
          const u = c / columns * 2 - 1;
          const bulge = (1 - u * u) * w * .24 + s * (.65 + 1.85 * f) + run.out;
          position.push(
            pts[i].x + side.x * u * w * .5 + front.x * bulge,
            pts[i].y + front.y * bulge,
            pts[i].z + side.z * u * w * .5 + front.z * bulge,
          );
          data.push(u, time, w, f);
          extra.push(r * 3.71 + s * 1.49, sf, drop);
        }
      }
      for (let i = 0; i < rows; i++) {
        for (let c = 0; c < columns; c++) {
          const k = start + i * (columns + 1) + c, n = k + columns + 1;
          index.push(k, n, k + 1, k + 1, n, n + 1);
        }
      }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("flow", new THREE.Float32BufferAttribute(data, 4));
  g.setAttribute("sheet", new THREE.Float32BufferAttribute(extra, 3));
  g.setIndex(index);
  return g;
}

/** Photorealistic liquid curtain shader shared by mountain falls and floating islands. */
export function waterMaterial(uniforms: Record<string, THREE.IUniform>, lightIn: string) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, transparent: true, depthWrite: false, side: THREE.DoubleSide, premultipliedAlpha: true,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, uniforms,
    vertexShader: `in vec4 flow; in vec3 sheet; out vec4 fl; out vec3 sh; out vec3 wp;
      void main(){ fl = flow; sh = sheet; vec4 w = modelMatrix * vec4(position, 1.); wp = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `precision highp float; ${airGlsl}${landLightGlsl}
      in vec4 fl; in vec3 sh; in vec3 wp; out vec4 o;
      float lightIn(vec3 p){ ${lightIn} }
      void main(){
        float across = fl.x * fl.z * .5, t = fl.y - clock * (1.28 + .24 * sh.y), f = fl.w, dist = length(wp - eye);
        // Organic turbulent cross-wind sway growing downward
        float sway = (texture(noiseMap, vec2(fl.y * .052 + sh.x, clock * .03)).r - .5) * (.45 + 4.4 * f);
        across += sway;
        // 3-scale liquid cascade: heavy plunging water chutes + braided whitewater billows + gravity-stretched silk/droplets!
        vec2 uvA = vec2(across * .13 + sh.x, t * .17);
        vec2 uvB = vec2(across * .052 + sh.x * 2.1, t * .095);
        vec2 uvS = vec2(across * .44 + sh.x * 1.3, t * .39);
        float braidA = texture(noiseMap, uvA).b;
        float braidAx = texture(noiseMap, uvA + vec2(.025, 0.)).b;
        float braidAy = texture(noiseMap, uvA + vec2(0., .025)).b;
        float braidB = texture(noiseMap, uvB).r;
        float silk = texture(noiseMap, uvS).b;
        float bead = texture(noiseMap, vec2(across * .24 + sh.x * .7, t * .30 - abs(fract(across * .20) - .5) * .18)).a;

        // Micro-surface relief gradient for crisp sparkling moonlight & sky reflections across water billows!
        float relief = clamp((braidA - braidAx) * 3.8 + (braidA - braidAy) * 2.8, -.65, .65);
        float core = braidA * .46 + braidB * .42 + (silk - .5) * .38;
        float body = mix(core, bead * .58 + silk * .50, smoothstep(.16, .84, f) * .64);
        // Ragged organic outer curtain borders (zero straight ribbon edges!)
        float edgeNoise = .40 * braidA + .30 * silk;
        float edge = 1. - smoothstep(.28 + edgeNoise, 1.0, abs(fl.x));
        float dens = smoothstep(.24 + .12 * sh.y + .04 * f, .74, body) * edge;

        // Whitewater aeration: surging foamy crests & explosive bottom impact billow
        float foamBurst = smoothstep(.50, .86, silk * .58 + bead * .58 + braidB * .22) * (.38 + .62 * f);
        float bottomBillow = smoothstep(.74, 1.0, f) * (.32 + .60 * braidB);
        dens = max(dens, edge * bottomBillow * .68);
        dens *= smoothstep(0., .03, f) * .45 + .55;
        dens *= 1. - smoothstep(.96, 1., f) * .45;

        float lit = lightIn(wp);
        vec3 V = normalize(eye - wp);
        float through = pow(max(0., dot(-V, moonDir)), 3.2);
        // Sparkling silver droplet glints catching moonlight along the falling water!
        float glint = pow(smoothstep(.60, .94, silk * bead * 1.65 + relief * .25), 2.8) * lit * smoothstep(1150., 50., dist);

        // Photorealistic glacial waterfall palette: deep translucent aqua-emerald lip -> bright silver-white aerated foam -> cyan-tinted plunge veil!
        vec3 deepGlacier = vec3(.14, .62, .78);
        vec3 foamWhite = vec3(.90, .97, 1.0);
        vec3 glacialCore = mix(deepGlacier, foamWhite, clamp(smoothstep(.04, .46, f) * .65 + foamBurst * .62 + relief * .24, 0., 1.));
        vec3 water = glacialCore * (keyLight * lit * (.62 + 1.15 * through + .55 * braidA + .32 * max(0., relief)) + fill * 2.25 + (auroraLow * .18 + auroraHigh * .08) * aurora);
        water += keyLight * glint * 2.4;
        // Subtle luminous cyan bioluminescence / aquatic refraction near sea impact
        water += vec3(.02, .36, .46) * smoothstep(.42, 1., f) * (.35 + .65 * tide) * .72;

        float alpha = clamp(dens, 0., 1.) * (.96 - .22 * sh.y) * smoothstep(4., 22., dist);
        o = vec4(throughAir(water * (.78 + .54 * body), wp) * alpha, alpha);
      }`,
  });
}

/** Churning whitewater plunge-pool boil & concentric expanding ripple rings on the water surface where falls hit! */
function plungePoolMesh(pools: { x: number; y: number; z: number; radius: number }[], uniforms: Record<string, THREE.IUniform>, lightIn: string) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1], 3));
  g.setIndex([0, 2, 1, 0, 3, 2]);
  const at = new Float32Array(pools.length * 4);
  pools.forEach((p, i) => at.set([p.x, p.y, p.z, p.radius], i * 4));
  g.setAttribute("at", new THREE.InstancedBufferAttribute(at, 4));
  g.instanceCount = pools.length;
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, transparent: true, depthWrite: false, premultipliedAlpha: true,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, uniforms,
    vertexShader: `${airGlsl} in vec4 at; out vec2 q; out vec3 wp; out float seed;
      void main(){
        q = position.xz; seed = fract(sin(dot(at.xz, vec2(12.98, 78.23))) * 43758.5);
        wp = vec3(at.x + position.x * at.w, at.y, at.z + position.z * at.w);
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.);
      }`,
    fragmentShader: `precision highp float; ${airGlsl}${landLightGlsl}
      in vec2 q; in vec3 wp; in float seed; out vec4 o;
      float lightIn(vec3 p){ ${lightIn} }
      void main(){
        float r = length(q); if (r > 1.) discard;
        float ang = atan(q.y, q.x);
        float n1 = texture(noiseMap, vec2(ang * .32 + seed, r * 1.4 - clock * .42)).b;
        float n2 = texture(noiseMap, wp.xz * .06 - vec2(clock * .08, -clock * .06)).r;
        // Boiling central impact froth + animated concentric expanding whitewater ripple rings!
        float boil = smoothstep(.52, .05, r) * (.55 + .65 * n1);
        float waves = sin(r * 26. - clock * 4.8 + n2 * 4.2) * .5 + .5;
        float rings = pow(waves, 2.6) * smoothstep(1.0, .25, r) * smoothstep(.08, .28, r) * (.45 + .65 * n2);
        float foam = clamp(boil * 1.15 + rings * .72, 0., 1.) * smoothstep(1.0, .62, r);
        float lit = lightIn(wp);
        vec3 col = mix(vec3(.12, .68, .82), vec3(.90, .97, 1.0), smoothstep(.18, .75, boil + rings * .65));
        col *= keyLight * lit * .82 + fill * 2.1 + auroraLow * aurora * .16;
        col += vec3(.04, .42, .52) * smoothstep(.85, .15, r) * .35;
        float a = clamp(foam * .86, 0., .92) * smoothstep(5., 26., length(wp - eye));
        o = vec4(throughAir(col, wp) * a, a);
      }`,
  });
  const mesh = new THREE.Mesh(g, material);
  mesh.frustumCulled = false; mesh.renderOrder = 6;
  return mesh;
}

/** Volumetric rising waterfall spray & backlit mist plumes. */
export function mistMesh(puffs: { x: number; y: number; z: number; size: number; rise: number }[], uniforms: Record<string, THREE.IUniform>, lightIn: string) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
  const at = new Float32Array(puffs.length * 3), mote = new Float32Array(puffs.length * 4);
  puffs.forEach((p, i) => { at.set([p.x, p.y, p.z], i * 3); mote.set([i * .618034 % 1, p.size, i * .381966 % 1, p.rise], i * 4); });
  g.setAttribute("at", new THREE.InstancedBufferAttribute(at, 3)); g.setAttribute("mote", new THREE.InstancedBufferAttribute(mote, 4));
  g.instanceCount = puffs.length;
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, transparent: true, depthWrite: false, premultipliedAlpha: true,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, uniforms,
    vertexShader: `${airGlsl} in vec3 at; in vec4 mote; out vec2 uvq; out float life, seed; out vec3 wp;
      void main(){ life = fract(clock * (.062 + .035 * mote.x) + mote.z); seed = mote.x; uvq = position.xy;
        vec3 c = at + vec3((mote.x - .5) * 12., 0., (fract(mote.x * 7.1) - .5) * 12.) * (.5 + life) + vec3(5.5, mote.w, 2.2) * life * vec3(1., 1. - .32 * life, 1.);
        float s = mote.y * (.58 + 1.05 * life), a = seed * 6.28 + life * .55; vec2 q = mat2(cos(a), sin(a), -sin(a), cos(a)) * position.xy * s;
        vec4 v = viewMatrix * vec4(c, 1.); wp = c; v.xy += q; gl_Position = projectionMatrix * v; }`,
    fragmentShader: `precision highp float; ${airGlsl}${landLightGlsl}
      in vec2 uvq; in float life, seed; in vec3 wp; out vec4 o;
      float lightIn(vec3 p){ ${lightIn} }
      void main(){ float r = length(uvq); if (r > 1.) discard;
        float n = texture(noiseMap, uvq * .14 + seed + clock * .004).r * .58 + texture(noiseMap, uvq * .36 + seed * 3.1).b * .52;
        float a = smoothstep(1., .08, r) * smoothstep(.22, .78, n + .28 * (1. - r)) * smoothstep(0., .16, life) * smoothstep(1., .40, life) * .42;
        a *= smoothstep(6., 42., length(wp - eye));
        float back = pow(max(0., dot(normalize(wp - eye), moonDir)), 2.8);
        vec3 tint = mix(vec3(.72, .90, 1.0), vec3(.56, .96, .92), aurora * .35);
        vec3 c = tint * (keyLight * lightIn(wp) * (.52 + 1.15 * back) + fill * 2.0 + auroraLow * aurora * .14);
        o = vec4(throughAir(c, wp) * a, a); }`,
  });
  const mesh = new THREE.Mesh(g, material); mesh.frustumCulled = false; mesh.renderOrder = 8;
  return mesh;
}

export async function buildFalls(scene: THREE.Scene, land: Land, mobile: boolean, signal: AbortSignal) {
  const list = await fetchRail("falls.json", signal).then(r => { if (!r.ok) throw Error("falls"); return r.json(); }) as { w: number; p: number[] }[];
  const runs = great(land);
  for (const f of list) {
    const points: THREE.Vector3[] = [];
    for (let i = 0; i < f.p.length; i += 3) points.push(new THREE.Vector3(f.p[i], f.p[i + 1], f.p[i + 2]));
    for (let k = 0; k < 3; k++) {
      for (let i = 1; i < points.length - 1; i++) {
        points[i].x = (points[i - 1].x + points[i].x * 2 + points[i + 1].x) / 4;
        points[i].z = (points[i - 1].z + points[i].z * 2 + points[i + 1].z) / 4;
        points[i].y = Math.max((points[i - 1].y + points[i].y * 2 + points[i + 1].y) / 4, land.heightAt(points[i].x, points[i].z) + .35);
      }
    }
    if (points.length > 2) runs.push({ width: f.w * 1.28, points, out: 2.1, sheets: mobile ? 2 : 3, mist: 8 });
  }
  const light = "vec2 q = abs(p.xz - vec2(0., -1280.)); return mix(.38, 1., bakedLight(p.xz, 1. - smoothstep(2380., 2530., max(q.x, q.y))).r) * cloudShade(p);";
  const uniforms = { ...airUniforms, lightNear: { value: land.lightNear }, lightFar: { value: land.lightFar }, cover5: { value: land.cover } };
  const sheets = new THREE.Mesh(sheetGeometry(runs), waterMaterial(uniforms, light));
  sheets.name = "Sky Rail falls"; sheets.frustumCulled = false; sheets.renderOrder = 7; scene.add(sheets);

  const puffs: Parameters<typeof mistMesh>[0] = [];
  const pools: { x: number; y: number; z: number; radius: number }[] = [];
  for (const run of runs) {
    const foot = run.points[run.points.length - 1];
    const n = mobile ? Math.ceil(run.mist * .58) : run.mist;
    const size = run.mist > 24 ? 32 : run.mist > 10 ? 18 : 7 + run.width * 1.1;
    // Base impact mist plumes
    for (let i = 0; i < n; i++) {
      const a = i * 2.4, r = run.width * .62 * Math.sqrt(i / n);
      puffs.push({ x: foot.x + Math.cos(a) * r, y: foot.y + 2 + (i % 4) * 3.5, z: foot.z + Math.sin(a) * r, size: size * (.72 + .62 * (i * .618 % 1)), rise: size * 1.8 });
    }
    // Mid-cliff bounce spray puffs on tall falls!
    if (run.points.length > 6 && run.points[0].y - foot.y > 45) {
      const mid = run.points[Math.floor(run.points.length * .58)];
      const mCount = mobile ? 2 : 4;
      for (let i = 0; i < mCount; i++) {
        puffs.push({ x: mid.x + (i - 1.5) * run.width * .28, y: mid.y, z: mid.z + (i % 2 ? 2 : -2), size: size * .55, rise: size * .9 });
      }
    }
    // Horizontal churning plunge-pool foam ring for falls hitting sea/fjord water
    if (foot.y < 6) {
      pools.push({ x: foot.x, y: .32, z: foot.z, radius: Math.max(12, run.width * 2.35) });
    }
  }
  const mist = mistMesh(puffs, uniforms, light); mist.name = "Sky Rail spray"; scene.add(mist);
  const plunge = pools.length ? plungePoolMesh(pools, uniforms, light) : null;
  if (plunge) { plunge.name = "Sky Rail plunge pools"; scene.add(plunge); }

  return {
    runs,
    dispose() {
      for (const m of [sheets, mist, ...(plunge ? [plunge] : [])]) {
        scene.remove(m); m.geometry.dispose(); (m.material as THREE.Material).dispose();
      }
    },
  };
}
