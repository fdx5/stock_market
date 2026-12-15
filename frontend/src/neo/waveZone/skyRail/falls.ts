import * as THREE from "three";
import { airGlsl, airUniforms } from "./air";
import { fetchRail, landCentre, near, type Land } from "./land";
import { landLightGlsl } from "./terrain";

/** A ground fall ends at its measured impact. A suspended island stream diffuses into mist. */
type Run = { width: number; points: THREE.Vector3[]; out: number; sheets: number; mist: number; main?: boolean; impact?: THREE.Vector3 };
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
    runs.push({ width, points, out: 0, sheets, mist, main: side === 0 });
  }
  // Residence infinity terrace waterfall spilling dramatically into the sea
  runs.push({
    width: 18,
    points: Array.from({ length: 12 }, (_, i) => new THREE.Vector3(0, Math.max(0, 14.72 - .5 * gravity * (i * .16) ** 2), -11.95 - i * .16 * 2.4)),
    out: 0, sheets: 3, mist: 10,
  });
  return runs;
}

// The source paths stop at the foot of a drop, sometimes high up the mountain.
// Mark a continuous channel on the actual ground, including the downhill runout.
// One single-channel mask for the whole valley, built once without an asset request.
function connectFalls(runs: Run[], land: Pick<Land, "heightAt">) {
  const n = 1024, cell = near.span / n, mask = new Uint8Array(n*n);
  const dab = (p: THREE.Vector3, radius: number, strength: number) => {
    const x = (p.x-landCentre.x)/cell+n/2-.5, z = (p.z-landCentre.z)/cell+n/2-.5;
    const r = radius/cell;
    for (let j = Math.max(0,Math.floor(z-r)); j <= Math.min(n-1,z+r); ++j) {
      for (let i = Math.max(0,Math.floor(x-r)); i <= Math.min(n-1,x+r); ++i) {
        const v = 1-((x-i)**2+(z-j)**2)/(r*r);
        if (v > 0) mask[j*n+i] = Math.max(mask[j*n+i], Math.round(255*v*v*strength));
      }
    }
  };
  for (const run of runs) {
    const path = run.points, last = path[path.length-1], prev = path[path.length-2];
    // Intersect a submerged final segment with the surface before placing the spray.
    const foot = last.clone();
    if (last.y < 0 && prev.y > 0) foot.lerp(prev, -last.y/(prev.y-last.y));
    foot.y = Math.max(0, land.heightAt(foot.x,foot.z));
    run.impact = foot;
    last.copy(foot);
    // Overshoot the contact slightly, so a wave trough or fine terrain displacement
    // cannot expose a flat end to the curtain.
    const end = foot.clone(); end.y -= foot.y === 0 ? 2.4 : 1.8;
    path.push(end);
    if (foot.y === 0) continue;
    let head = foot.clone(), heading = Math.atan2(foot.z-prev.z,foot.x-prev.x);
    const channel = [head];
    for (let k=0; k<32 && head.y>0; ++k) {
      let score = 0, best = head, direction = heading;
      for (let a=-6; a<=6; ++a) {
        const turn = a*Math.PI/7, angle = heading+turn;
        const x = head.x+4*Math.cos(angle), z = head.z+4*Math.sin(angle);
        const y = land.heightAt(x,z);
        const gain = (head.y-y)*(.65+.35*Math.cos(turn));
        if (gain > score+.005) { best = new THREE.Vector3(x,y,z); direction=angle; score=gain; }
      }
      if (best === head) break;
      channel.push(best); head=best; heading=direction;
    }
    for (let k=0;k<channel.length;k++) {
      const fade = head.y<=0 ? 1 : Math.min(1,(channel.length-k)/6);
      dab(channel[k], run.width*(.82+.5*Math.exp(-k*.48))+3, Math.max(k===0 ? 1 : 0,fade));
    }
  }
  const texture = new THREE.DataTexture(mask,n,n,THREE.RedFormat);
  texture.magFilter = THREE.LinearFilter; texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true; texture.needsUpdate = true;
  return texture;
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
        const f = THREE.MathUtils.clamp((head - pts[i].y) / drop,0,1), a = pts[Math.max(0, i - 1)], b = pts[Math.min(rows, i + 1)];
        v.copy(b).sub(a).normalize();
        // Keep one stable outward normal even when a terrain sample rolls uphill.
        front.copy(flow).multiplyScalar(Math.max(0,-v.y));
        front.y = Math.max(0,v.dot(flow)); front.normalize();
        const left = rows-i;
        const contact = run.impact ? THREE.MathUtils.smoothstep(left,0,Math.min(rows*.28,7)) : 1;
        const spread = .88+.38*f+s*.09;
        const w = run.width * spread * (1+.17*(1-contact));
        for (let c = 0; c <= columns; c++) {
          const u = c / columns * 2 - 1;
          const corrugation = Math.sin(u*8.3+r*1.4+s)*.045*w;
          const bulge = ((1-u*u)*w*.13 + corrugation + s*(.36+1.05*f) + run.out)*contact;
          position.push(
            pts[i].x + side.x*u*w*.5 + front.x*bulge,
            pts[i].y + front.y*bulge,
            pts[i].z + side.z*u*w*.5 + front.z*bulge,
          );
          data.push(u, time, w, f);
          extra.push(r * 3.71 + s * 1.49, sf, run.impact ? 1-contact : -f);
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
        float edge = 1. - smoothstep(.15 + edgeNoise*.8, .76+.24*braidB, abs(fl.x+.095*(bead-.5)*f));
        float dens = smoothstep(.24 + .12 * sh.y + .04 * f, .74, body) * edge;

        // Whitewater aeration: surging foamy crests & explosive bottom impact billow
        float foamBurst = smoothstep(.50, .86, silk * .58 + bead * .58 + braidB * .22) * (.38 + .62 * f);
        float bottomBillow = smoothstep(.74, 1.0, f) * (.22 + .48 * braidB);
        dens = max(dens, edge * bottomBillow * .68);
        dens *= smoothstep(0., .03, f) * .45 + .55;
        // Thin the hanging threads at different heights. Grounded falls keep an
        // aerated core right through the impact, without a straight alpha cutoff.
        float breakup = clamp(.41*silk+.38*braidB+.36*bead,0.,1.);
        dens *= 1.-smoothstep(.54+.26*breakup,.895+.105*breakup,-sh.z);
        dens *= mix(.60,1.12,smoothstep(.12,.76,breakup));
        dens += max(0.,sh.z)*edge*(.14+.24*breakup);

        float lit = lightIn(wp);
        vec3 V = normalize(eye - wp);
        float through = pow(max(0., dot(-V, moonDir)), 3.2);
        // Sparkling silver droplet glints catching moonlight along the falling water!
        float glint = pow(smoothstep(.60, .94, silk * bead * 1.65 + relief * .25), 2.8) * lit * (1.-smoothstep(50.,1150.,dist));

        // Photorealistic glacial waterfall palette: deep translucent aqua-emerald lip -> bright silver-white aerated foam -> cyan-tinted plunge veil!
        vec3 deepGlacier = vec3(.14, .62, .78);
        vec3 foamWhite = vec3(.90, .97, 1.0);
        vec3 glacialCore = mix(deepGlacier, foamWhite, clamp(smoothstep(.04, .46, f) * .65 + foamBurst * .62 + relief * .24, 0., 1.));
        vec3 water = glacialCore * (keyLight * lit * (.62 + 1.15 * through + .55 * braidA + .32 * max(0., relief)) + fill * 2.25 + (auroraLow * .18 + auroraHigh * .08) * aurora);
        water += keyLight * glint * 2.4;
        // Subtle luminous cyan bioluminescence / aquatic refraction near sea impact
        water += vec3(.02, .36, .46) * smoothstep(.42, 1., f) * (.35 + .65 * tide) * .72;

        float alpha = clamp(dens, 0., 1.) * (.96 - .22 * sh.y) * smoothstep(4., 22., dist);
        o = vec4(throughAir(water * (.34 + .50 * body + .30*breakup), wp) * alpha, alpha);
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
        float boil = (1.-smoothstep(.05,.52,r)) * (.55 + .65 * n1);
        float waves = sin(r * 26. - clock * 4.8 + n2 * 4.2) * .5 + .5;
        float rings = pow(waves, 2.6) * (1.-smoothstep(.25,1.,r)) * smoothstep(.08, .28, r) * (.45 + .65 * n2);
        float foam = clamp(boil * 1.15 + rings * .72, 0., 1.) * (1.-smoothstep(.62,1.,r));
        float lit = lightIn(wp);
        vec3 col = mix(vec3(.12, .68, .82), vec3(.90, .97, 1.0), smoothstep(.18, .75, boil + rings * .65));
        col *= keyLight * lit * .82 + fill * 2.1 + auroraLow * aurora * .16;
        col += vec3(.04, .42, .52) * (1.-smoothstep(.15,.85,r)) * .35;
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
        float a = (1.-smoothstep(.08,1.,r)) * smoothstep(.22, .78, n + .28 * (1. - r)) * smoothstep(0., .16, life) * (1.-smoothstep(.40,1.,life)) * .31;
        a *= smoothstep(6., 42., length(wp - eye));
        float back = pow(max(0., dot(normalize(wp - eye), moonDir)), 2.8);
        vec3 tint = mix(vec3(.72, .90, 1.0), vec3(.56, .96, .92), aurora * .35);
        vec3 c = tint * (keyLight * lightIn(wp) * (.52 + 1.15 * back) + fill * 2.0 + auroraLow * aurora * .14);
        o = vec4(throughAir(c, wp) * a, a); }`,
  });
  const mesh = new THREE.Mesh(g, material); mesh.frustumCulled = false; mesh.renderOrder = 8;
  return mesh;
}

// A persistent fan of turbulent jets bridges the sheet and the spray. Each
// arc launches from the same footprint as its curtain, then breaks into droplets.
function splashMesh(runs: Run[], mobile: boolean, uniforms: Record<string, THREE.IUniform>) {
  const pos: number[] = [], idx: number[] = [], at: number[] = [], arc: number[] = [];
  const steps = mobile ? 5 : 8;
  for (let j=0;j<=steps;j++) {
    pos.push(-1,j/steps,0,1,j/steps,0);
    const k = j*2;
    if (j) idx.push(k-2,k-1,k,k,k-1,k+1);
  }
  for (const run of runs) {
    const foot = run.impact!, start = run.points[0], w = run.width;
    const facing = Math.atan2(foot.z-start.z,foot.x-start.x);
    const count = Math.ceil(w*(mobile ? 1.4 : 2.6));
    for (let i=0;i<count;i++) {
      const u = (i+.5)/count*2-1, seed = (i*.618034+Math.abs(foot.x)*.37)%1;
      const angle = facing+u*.85+(seed-.5)*1.52;
      const length = (2+w*.72)*(.45+.67*seed);
      at.push(foot.x-Math.sin(facing)*u*w*.53,foot.y-.24,foot.z+Math.cos(facing)*u*w*.53,seed);
      arc.push(Math.cos(angle)*length,Math.sin(angle)*length,1+w*(.11+.24*(i*.367%1)),.62+w*.055);
    }
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position",new THREE.Float32BufferAttribute(pos,3)); g.setIndex(idx);
  g.setAttribute("at",new THREE.InstancedBufferAttribute(new Float32Array(at),4));
  g.setAttribute("arc",new THREE.InstancedBufferAttribute(new Float32Array(arc),4));
  g.instanceCount = at.length/4;
  const mesh = new THREE.Mesh(g,new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, transparent:true, depthWrite:false, side:THREE.DoubleSide, uniforms,
    vertexShader: `${airGlsl}
      in vec4 at, arc; out vec3 spray; out vec3 wp;
      void main(){
        float t=position.y;
        float pulse=.81+.19*sin(clock*(2.9+at.w)+at.w*42.);
        wp=at.xyz+vec3(arc.x*t,arc.z*4.*t*(1.-t),arc.y*t)*pulse;
        vec4 v=viewMatrix*vec4(wp,1.);
        v.x+=position.x*arc.w*(.65+t);
        spray=vec3(position.xy,at.w);
        gl_Position=projectionMatrix*v;
      }`,
    fragmentShader: `precision highp float; ${airGlsl}
      in vec3 spray; in vec3 wp; out vec4 o;
      void main(){
        vec2 uv=vec2(spray.x*.083+spray.z,spray.y*.23-clock*.19);
        vec4 n=texture(noiseMap,uv);
        float a=(1.-smoothstep(.08,.94,abs(spray.x)))*(1.-smoothstep(.54,.98,spray.y));
        a*=smoothstep(.18+.41*spray.y,.87,n.b*.62+n.a*.66);
        float d=distance(eye,wp);
        a*=smoothstep(3.,16.,d)*(1.-smoothstep(410.,920.,d));
        vec3 c=vec3(.62,.88,1.)*(keyLight*(.49+.57*n.r)+fill*2.2);
        o=vec4(throughAir(c,wp),a*.85);
      }`,
  }));
  mesh.name="Sky Rail impact spray"; mesh.frustumCulled=false; mesh.renderOrder=8;
  mesh.material.forceSinglePass=true;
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
  const drainage = connectFalls(runs,land);
  const light = "vec2 q = abs(p.xz - vec2(0., -1280.)); return mix(.38, 1., bakedLight(p.xz, 1. - smoothstep(2380., 2530., max(q.x, q.y))).r) * cloudShade(p);";
  const uniforms = { ...airUniforms, lightNear: { value: land.lightNear }, lightFar: { value: land.lightFar }, cover5: { value: land.cover } };
  const sheets = new THREE.Mesh(sheetGeometry(runs), waterMaterial(uniforms, light));
  sheets.name = "Sky Rail falls"; sheets.frustumCulled = false; sheets.renderOrder = 7; scene.add(sheets);

  const puffs: Parameters<typeof mistMesh>[0] = [];
  const pools: { x: number; y: number; z: number; radius: number }[] = [];
  for (const run of runs) {
    const foot = run.impact!;
    const n = mobile ? Math.ceil(run.mist * .58) : run.mist;
    const size = run.mist > 24 ? 19 : run.mist > 10 ? 12 : 4 + run.width * .83;
    // Base impact mist plumes
    for (let i = 0; i < n; i++) {
      const a = i * 2.4, r = run.width * .62 * Math.sqrt(i / n);
      puffs.push({ x: foot.x + Math.cos(a) * r, y: foot.y + .4 + (i % 4) * size*.09, z: foot.z + Math.sin(a) * r, size: size * (.72 + .62 * (i * .618 % 1)), rise: size * 1.28 });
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
    if (foot.y === 0) {
      pools.push({ x: foot.x, y: .32, z: foot.z, radius: Math.max(12, run.width * 2.35) });
    }
  }
  const splash = splashMesh(runs,mobile,uniforms); scene.add(splash);
  const mist = mistMesh(puffs, uniforms, light); mist.name = "Sky Rail spray"; scene.add(mist);
  const plunge = pools.length ? plungePoolMesh(pools, uniforms, light) : null;
  if (plunge) { plunge.name = "Sky Rail plunge pools"; scene.add(plunge); }

  return {
    plunge: runs.find(run => run.main)?.impact ?? new THREE.Vector3(-1046,0,-1004), drainage,
    dispose() {
      drainage.dispose();
      for (const m of [sheets, splash, mist, ...(plunge ? [plunge] : [])]) {
        scene.remove(m); m.geometry.dispose(); (m.material as THREE.Material).dispose();
      }
    },
  };
}
