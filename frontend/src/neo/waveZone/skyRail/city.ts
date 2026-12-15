import * as THREE from "three";
import { airGlsl, airUniforms } from "./air";
import type { Land } from "./land";
import { pointAt, routeLength } from "./route";
import { surfaceGlsl, surfaceUniforms } from "./surface";

/** 2050 Neo-Futuristic Coastal Metropolis:
 *  - Sculptural multi-archetype supertall skyline (aerodynamic wing-blades, faceted tri-star crystal shards,
 *    twisting helical glass-titanium ribbons, stepped biophilic arcologies) — zero plain cylindrical tubes!
 *  - Iconic 520m tri-petal Aether Hyper-Spire encircled by suspended luminous orbital halo rings & sky-beam
 *  - Curved parabolic illuminated glass sky-bridges, floating hero-tower crown halos, radial marina piers,
 *    volumetric skyline beacons, sweeping multi-altitude aerial traffic, and live holographic market quote rings. */
export type CityQuote = { label: string; value?: number | null; change?: number | null; us?: boolean };
const cx = 812, cz = -1785;
const additive = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor } as const;

export function buildCity(scene: THREE.Scene, land: Land, mobile: boolean) {
  const gone: (() => void)[] = [], parts: THREE.Object3D[] = [];
  const keep = <T extends THREE.Mesh | THREE.Points>(m: T, name: string, order = 0) => {
    m.name = name; m.frustumCulled = false; m.renderOrder = order; scene.add(m); parts.push(m);
    gone.push(() => { scene.remove(m); m.geometry.dispose(); (m.material as THREE.Material).dispose(); });
    return m;
  };
  let seed = 20261215;
  const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const line: THREE.Vector3[] = [];
  for (let s = 0; s < routeLength; s += 12) { const p = pointAt(s, new THREE.Vector3()); if (Math.hypot(p.x - cx, p.z - cz) < 780) line.push(p); }

  // =========================================================================
  // 1. MULTI-ARCHETYPE NEO-FUTURISTIC SUPERTALLS & 520M AETHER HYPER-SPIRE
  // =========================================================================
  // Phones and tablets: a third of the facets; the facade detail lives in the shader, not the mesh.
  const sides = mobile ? 24 : 36, rows = mobile ? 9 : 18, pos: number[] = [], idx: number[] = [];
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= sides; i++) pos.push(i / sides, j / rows, 0);
  for (let j = 0; j < rows; j++) for (let i = 0; i < sides; i++) { const k = j * (sides + 1) + i, m = k + sides + 1; idx.push(k, m, k + 1, k + 1, m, m + 1); }
  const top = pos.length / 3;
  for (let i = 0; i <= sides; i++) pos.push(i / sides, 1, 1);
  pos.push(0, 1, 2);
  for (let i = 0; i < sides; i++) idx.push(top + i, top + sides + 1, top + i + 1);
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);

  const a: number[] = [], b: number[] = [], c: number[] = [];
  const placed: { x: number; z: number; r: number; h: number; y: number }[] = [];
  const heroHalos: { x: number; y: number; z: number; r: number; tilt: number; color: number }[] = [];

  // arch encoded in cut.z: 0=Wing-Blade Sail, 1=Tri-Star Crystal Shard, 2=Faceted Diamond Monolith, 3=Stepped Arcology Hex
  const tower = (x: number, z: number, w: number, d: number, h: number, style: number, yaw: number, taper: number, twist: number, arch: number) => {
    const y = land.heightAt(x, z) - 3, id = rnd();
    const put = (y0: number, hh: number, kw: number, kd: number, st: number, tp: number, ar = arch, tw = twist) => {
      a.push(x, y + y0, z, hh); b.push(w * kw, d * kd, yaw, st); c.push(tp, st === 2 ? 0 : tw, ar, id);
    };
    if (style) {
      // Iconic 520m Tri-Petal Aether Hyper-Spire: sculpted flared podium, sweeping twisted tri-wing monolith, needle crown
      put(0, 62, 1.42, 1.42, 1, .84, 1, .6);
      put(54, h - 54, 1.04, 1.04, 1, taper, 1, twist);
      put(h - 10, 96, .08, .08, 2, .08, 1, 0);
      return;
    }
    const kind = (id * 13.73) % 1;
    if (h > 105 && kind < .30) {
      // Sweeping Aerodynamic Wing-Blade Sail Tower (wide sleek razor foil with slanted crystal crown!)
      put(0, h * .16, 1.15, 1.10, 0, .92, 0, twist * .2);
      put(h * .14, h * .86, 1.0, .62, 0, Math.min(taper, .56), 0, twist * .85);
      if (h > 155) put(h - 2, 26 + h * .12, .035, .035, 2, .12, 1, 0);
    } else if (h > 95 && kind < .58) {
      // Sculptural Tri-Star Crystalline Shard Spire (3 flared curved glass-titanium wings tapering sharply!)
      put(0, h * .22, 1.12, 1.12, 0, .88, 1, twist * .3);
      put(h * .20, h * .80, .95, .95, 0, Math.min(taper, .48), 1, twist);
      if (h > 140) put(h - 3, 28 + h * .14, .038, .038, 2, .10, 1, 0);
    } else if (h > 80 && kind < .82) {
      // Stepped Terraced Biophilic Arcology with illuminated hanging sky-gardens & recessed crown lantern!
      const h1 = h * .30, h2 = h * .66;
      put(0, h1, 1.14, 1.08, 0, .94, 3, 0);
      put(h1 - 1, h2 - h1, .86, .82, 0, .86, 2, twist * .4);
      put(h2 - 1, h - h2, .64, .60, 0, .68, 2, twist * .6);
      if (h > 135) put(h - 1, 20 + h * .10, .036, .036, 2, .14, 1, 0);
    } else {
      // Faceted Diamond Prism Blade with cantilevered penthouse crown
      put(0, h, 1.02, .78, 0, taper, 2, twist * .7);
      if (h > 90) put(h - .8, 9, .54, .48, 2, .78, 2, 0);
    }
  };
  tower(cx, cz, 78, 78, 515, 1, .3, .42, 2.2, 1);
  placed.push({ x: cx, z: cz, r: 74, h: 515, y: land.heightAt(cx, cz) });
  // Suspended illuminated architectural orbital halos around the central 520m Hyper-Spire!
  heroHalos.push(
    { x: cx, y: 178, z: cz, r: 62, tilt: .12, color: 0 },
    { x: cx, y: 312, z: cz, r: 48, tilt: -.14, color: 1 },
    { x: cx, y: 448, z: cz, r: 34, tilt: .08, color: 0 },
  );

  for (let tries = 0; tries < 6400 && placed.length < (mobile ? 250 : 470); tries++) {
    const r = 82 + 495 * Math.sqrt(rnd()), an = rnd() * Math.PI * 2, x = cx + Math.cos(an) * r, z = cz + Math.sin(an) * r, ground = land.heightAt(x, z);
    if (ground < 3 || ground > 32) continue;
    if (Math.abs(Math.sin(an * 4)) < .09 || Math.abs((r - 132) % 96 - 48) > 41) continue;
    // Asymmetric sculptural footprints: wide aerodynamic blades mixed with bold crystal monoliths!
    const wideBlade = rnd() < .42;
    const w = wideBlade ? 24 + rnd() * 20 : 16 + rnd() * 20;
    const d = wideBlade ? 12 + rnd() * 10 : 16 + rnd() * 20;
    const half = Math.hypot(w, d) / 2;
    if (placed.some(p => Math.hypot(p.x - x, p.z - z) < p.r * .62 + half + 6)) continue;
    let h = r < 185 ? 85 + rnd() * 120 : r < 285 ? 88 + rnd() * 98 : (105 + rnd() ** 2 * 290) * Math.exp(-(((r - 280) / 345) ** 2)) + 32;
    for (const p of line) {
      const gap = Math.hypot(p.x - x, p.z - z) - half;
      if (gap < 40) h = Math.min(h, p.y - ground - 36); else if (gap < 68 && r > 190) h = Math.min(h, p.y - ground + 58);
    }
    if (h < 22) continue;
    const s = rnd(), arch = Math.floor(rnd() * 4);
    const yaw = Math.atan2(z - cz, x - cx) + (rnd() < .5 ? 0 : Math.PI / 2);
    const taper = s < .46 ? .46 + rnd() * .26 : .74 + rnd() * .20;
    const twist = s > .58 ? (1.8 + rnd() * 1.4) * (rnd() < .5 ? 1 : -1) : 0;
    tower(x, z, w, d, h, 0, yaw, taper, twist, arch);
    placed.push({ x, z, r: half, h, y: ground });
    // Crown floating luminous orbital rings around select tall marquee towers!
    if (h > 205 && heroHalos.length < (mobile ? 8 : 14) && r > 130) {
      heroHalos.push({ x, y: ground + h * .82, z, r: Math.max(w, d) * .68 + 6, tilt: (rnd() - .5) * .32, color: heroHalos.length % 3 });
    }
  }
  // Keep the merged draw, but submit only the sections inside the lens.
  // Allow for the swept crowns, twisted wings and overhanging podiums.
  const source = [a, b, c];
  const buffers = source.map((data, i) => {
    const attribute = new THREE.InstancedBufferAttribute(new Float32Array(data), 4);
    attribute.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute(["at", "form", "cut"][i], attribute);
    return attribute;
  });
  g.instanceCount = a.length / 4;
  const bounds = Array.from({ length: g.instanceCount }, (_, i) => {
    const k = 4 * i, x = a[k], y = a[k+1], z = a[k+2], w = Math.max(b[k], b[k+1]);
    return new THREE.Box3(new THREE.Vector3(x-w,y-w,z-w), new THREE.Vector3(x+w,y+a[k+3]+w,z+w));
  });
  const submitted = new Int32Array(bounds.length).fill(-1);
  function select(frustum: THREE.Frustum) {
    let count = 0, changed = false;
    for (let i = 0; i < bounds.length; ++i) {
      if (!frustum.intersectsBox(bounds[i])) continue;
      if (submitted[count] !== i) {
        submitted[count] = i;
        changed = true;
        for (let j = 0; j < 3; j++) {
          const data = source[j], k = i * 4;
          buffers[j].setXYZW(count, data[k], data[k+1], data[k+2], data[k+3]);
        }
      }
      count++;
    }
    if (changed) for (const attr of buffers) {
      attr.clearUpdateRanges(); attr.addUpdateRange(0, count * 4); attr.needsUpdate = true;
    }
    g.instanceCount = count;
  }

  keep(new THREE.Mesh(g, new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, side: THREE.DoubleSide, uniforms: surfaceUniforms(),
    vertexShader: `precision highp float; ${airGlsl} in vec4 at, form, cut; out vec3 wp; flat out vec4 seeds; out vec3 face; out float up, cap, seam; flat out float tall;
      // 4 distinct neo-futuristic cross-sections (zero plain cylinders!)
      vec2 outline(float u, float arch){
        float q = u * 6.2831853; vec2 c = vec2(cos(q), sin(q));
        if (arch < .5) {
          // Archetype 0: Aerodynamic Sweeping Wing-Blade / Lens Sail (sharp leading edges!)
          float cs = cos(q), sn = sin(q);
          return vec2(cs * 1.24, sign(sn) * pow(abs(sn), 1.38) * .68 * (1. - .26 * cs * cs));
        } else if (arch < 1.5) {
          // Archetype 1: Sculptural Tri-Star Crystal Shard (3 sweeping curved glass-titanium wings!)
          float r = .74 + .36 * cos(3. * q);
          return c * r;
        } else if (arch < 2.5) {
          // Archetype 2: Faceted Crystalline Diamond / Lozenge Blade
          vec2 d = c / (abs(c.x) * .88 + abs(c.y) * 1.05 + .001);
          return mix(d, c / max(abs(c.x), abs(c.y)), .28) * 1.05;
        } else {
          // Archetype 3: Chamfered Octagonal Arcology Monolith
          return c / max(max(abs(c.x), abs(c.y)), (abs(c.x) + abs(c.y)) * .74);
        }
      }
      void main(){
        float t = position.y;
        // Parabolic aerodynamic taper (sleek sculpted waist + soaring needle crown)
        float curveTaper = form.w > .5 ? smoothstep(0., 1., t) * .92 + .18 * pow(t, 3.) : pow(smoothstep(.04, 1., t), 1.25);
        float k = mix(1., cut.x, curveTaper);
        // Subtle mid-tower sculptural aerodynamic bulge on wing-blade sails
        if (form.w < .5 && cut.z < .5) k *= 1. + .12 * sin(t * 3.14159);
        if (position.z > 1.5) k = 0.;
        vec2 o = outline(position.x, cut.z);
        vec2 p = o * .5 * form.xy * k;
        if (form.w > .5 && form.w < 1.5) p *= .24 + .76 * k;
        float a = form.z + cut.y * t, cs = cos(a), sn = sin(a);
        p = mat2(cs, sn, -sn, cs) * p;
        // Dramatic diagonal laser-cut glass crowns on blade & shard supertalls!
        float slant = form.w < .5 && cut.w > .42 ? smoothstep(.62, 1., t) * (o.x * form.x * .34) : 0.;
        wp = vec3(at.x + p.x, at.y + t * at.w + slant, at.z + p.y);
        seeds = vec4(cut.w, form.w, cut.z, at.w); up = t * at.w; cap = position.z; tall = at.w;
        // Track architectural ridge edges for crisp luminous vertical titanium fins!
        seam = cut.z < .5 ? abs(cos(position.x * 6.2831853)) : cut.z < 1.5 ? (.5 + .5 * cos(position.x * 18.84955)) : pow(max(abs(cos(position.x * 6.2831853)), abs(sin(position.x * 6.2831853))), 4.);
        float per = (form.x + form.y) * 2.1;
        float bays = max(10., floor(per / 1.55));
        face = vec3(position.x * bays, at.y + up, bays);
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.);
      }`,
    fragmentShader: `precision highp float; ${airGlsl}${surfaceGlsl} in vec3 wp; flat in vec4 seeds; in vec3 face; in float up, cap, seam; flat in float tall; out vec4 o;
      float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      void main(){
        vec3 v = normalize(eye - wp), n = normalize(cross(dFdx(wp), dFdy(wp)));
        if (dot(n, v) < 0.) n = -n;
        float dist = length(wp - eye);
        float arch = seeds.z;
        if (cap > .5){
          // Luminous glazed penthouse observatory roofs
          vec3 roof = surface(vec3(0., 1., 0.), v, vec3(.05, .08, .12), .18, .78, 1.);
          o = vec4(throughAir(roof + vec3(.08, .26, .34) * .25, wp), 1.); return;
        }
        if (seeds.y > 1.5){
          // Sculpted luminous titanium antenna spire + aviation pulse beacon
          float blink = .5 + .5 * sin(clock * 2.6 + seeds.x * 40.);
          vec3 mast = surface(n, v, vec3(.22, .26, .34), .10, .92, 1.)
            + vec3(1., .20, .14) * smoothstep(tall - 3.2, tall, up) * blink * 5.6
            + mix(vec3(.18, .92, 1.), vec3(.98, .78, .44), step(.55, seeds.x)) * (.55 + .55 * smoothstep(tall - 2.0, tall, up));
          o = vec4(throughAir(mast, wp), 1.); return;
        }

        // Next-gen mirror-sapphire, obsidian & silver-platinum curtain wall (crisp futuristic aesthetic — zero muddy brown!)
        float kind = fract(seeds.x * 9.7);
        vec2 q = vec2(face.x / (kind < .35 ? 1.5 : kind < .70 ? 2.8 : 2.1), face.y / 3.8);
        vec2 id = floor(q), f = fract(q), w = fwidth(q);
        float blur = clamp(max(w.x, w.y) * 1.1 - .22, 0., 1.);
        float floorHash = h21(vec2(seeds.x * 23., id.y));
        // Double-height open sky-lobbies & recessed mechanical shadow bands for dramatic scale!
        float skyLobby = step(.91, fract((id.y + floor(seeds.x * 11.)) / 16.));
        float mechFloor = step(.93, fract((id.y + floor(seeds.x * 19.) + 7.) / 16.)) * (1. - skyLobby);
        float lived = h21(vec2(floor(id.x / 5.) + seeds.x * 91., id.y)) * .50 + floorHash * .28 + h21(id + seeds.x * 37.) * .22;
        float on = smoothstep(.56, .68, lived + .04 * sin(seeds.x * 60.)) * (1. - mechFloor);

        // Ultra-sleek horizontal platinum slab edges + crisp floor-to-ceiling panoramic glass mullions
        vec2 m = kind < .35 ? vec2(.06, .18) : kind < .70 ? vec2(.025, .24) : vec2(.09, .10);
        vec2 e = smoothstep(m, m + .022 + w, f) * smoothstep(m, m + .022 + w, 1. - f);
        float pane = e.x * e.y;
        float farShimmer = (.08 + .15 * h21(vec2(floor(face.x * .30), floor(up * .07)))) * (1. - mechFloor);
        float lit = mix(on * pane, farShimmer, blur);

        // Refined 2050 interior palette: ice-cyan studios, pearl-ivory offices, warm champagne penthouses
        float temp = fract(seeds.x * 7.3 + floorHash * .65 + h21(id) * .18);
        vec3 iceCyan = vec3(.42, .90, 1.0);
        vec3 pearlIvory = vec3(.94, .96, 1.0);
        vec3 champagne = vec3(1.0, .78, .44);
        vec3 tint = temp < .44 ? iceCyan : temp < .74 ? pearlIvory : champagne;
        tint *= mix(.52 + .92 * h21(id + 9.1), 1.0, blur);

        // High-reflectivity cobalt-obsidian & silver-blue architectural curtain-wall glass!
        vec3 glassBase = seeds.x < .36 ? vec3(.018, .042, .086)
                       : seeds.x < .70 ? vec3(.032, .058, .082)
                       : vec3(.062, .072, .092);
        vec3 glass = surface(n, v, glassBase * .8, .07, .62, 1.);
        // Brushed bright silver-titanium architectural slabs & mullions catching moonlight & twilight horizon!
        vec3 titanium = surface(n, v, vec3(.15, .18, .23), .26, .82, 1.);

        // Sculptural brushed-platinum exterior diagrid exoskeleton on tall curved/shard towers!
        float diag = 0.;
        if (tall > 110. && (arch < 1.5 || kind > .42)) {
          float d1 = abs(fract(face.x * .14 + up * .034) - .5);
          float d2 = abs(fract(face.x * .14 - up * .034) - .5);
          diag = smoothstep(.042, .012, min(d1, d2)) * (1. - blur * .68);
        }
        // Subtle parallax vertical depth gradient inside each lit window
        float depthGrad = .62 + .38 * smoothstep(1., .12, f.y);
        vec3 c = mix(titanium, glass, mix(pane, .86, blur));
        c = mix(c, surface(n, v, vec3(.30, .35, .44), .18, .90, 1.), diag * .80);
        c += tint * lit * (.92 + .42 * cosmic) * depthGrad;

        // Luminous carved sky-lobby atriums & glowing biophilic emerald hanging sky-gardens!
        vec3 lobbyColor = fract(seeds.x * 17.) < .55 ? vec3(.10, .96, .78) : vec3(.22, .86, 1.0);
        c += lobbyColor * skyLobby * pane * (1. - blur * .4) * 1.15;
        float garden = exp(-pow((mod(up, 64.) - 32.) * .38, 2.)) * step(.52, fract(seeds.x * 4.9)) * step(36., up) * step(up, tall - 18.);
        c += mix(vec3(.08, .96, .72), vec3(.28, .90, 1.0), step(.5, fract(seeds.x * 13.))) * garden * 1.25;

        // Crisp futuristic accent palette: electric cyan, aurora mint, champagne gold, subtle violet
        vec3 neon = seeds.x < .42 ? vec3(.14, .92, 1.0)
                  : seeds.x < .70 ? vec3(1.0, .78, .40)
                  : seeds.x < .88 ? vec3(.18, .96, .78)
                  : vec3(.72, .48, 1.0);
        // Razor-sharp vertical illuminated spine fins tracing the sculpted architectural wings!
        float ridgeBlade = smoothstep(.91, .995, seam) * smoothstep(14., tall * .96, up);
        c += neon * ridgeBlade * (.55 + .85 * step(.42, fract(seeds.x * 11.7)));
        // Sleek chamfered crown light trim (refined thin architectural band instead of bulky blocks)
        float crownTrim = exp(-pow((tall - up - 2.2) * 1.35, 2.));
        c += neon * crownTrim * step(.22, fract(seeds.x * 5.7)) * 1.45;

        // Iconic 520m Aether Hyper-Spire: twin crystalline plasma helices + radiant platinum-cyan summit
        if (seeds.y > .5){
          float sp1 = (fract(face.x / face.z * 3. + up * .0052 - clock * .038) - .5) * 18.;
          float sp2 = (fract(face.x / face.z * 3. - up * .0040 + clock * .026) - .5) * 20.;
          c += mix(vec3(.16, .92, 1.), vec3(1., .84, .52), smoothstep(60., 490., up)) * exp(-sp1 * sp1) * 2.8;
          c += vec3(.26, .96, .82) * exp(-sp2 * sp2) * 1.45;
          c += vec3(.86, .96, 1.0) * exp(-(tall - up) * .028) * 2.6 * step(300., tall);
        }
        // Media facades: a band of LED wall scrolling in the market's colours, red rising and blue falling.
        float media = step(.74, fract(seeds.x * 3.1)) * smoothstep(tall * .36, tall * .38, up) * smoothstep(tall * .56, tall * .54, up) * step(90., tall);
        if (media > 0.){
          float dir = fract(seeds.x * 5.) < .5 ? -1. : 1., row = floor(up / 2.6), col = floor(face.x * .42 + clock * .9 * dir);
          float cellOn = step(.42, h21(vec2(col, row + floor(clock * .5)))), dot2 = smoothstep(.5, .3, length(fract(vec2(face.x * .42 + clock * .9 * dir, up / 2.6)) - .5));
          vec3 mc = h21(vec2(col * .37, row)) < .55 ? vec3(1., .20, .30) : vec3(.20, .50, 1.);
          c = mix(c, mc * (.08 + 1.9 * cellOn * mix(dot2, .55, blur)), media * .92);
        }
        // Refined cyan-gold metropolitan waterfront ambient bounce at podium base
        c += mix(vec3(.16, .74, .96), vec3(1., .64, .30), .48) * .42 * exp(-up * .048) * smoothstep(2600., 350., dist);
        o = vec4(throughAir(c, wp), 1.);
      }`,
  })), "Sky Rail city");

  // =========================================================================
  // 2. FLOATING HOLOGRAPHIC ORBITAL HALO RINGS AROUND HYPER-SPIRE & HERO TOWERS
  // =========================================================================
  if (heroHalos.length) {
    const ringGeo = new THREE.TorusGeometry(1, .032, 10, 72).rotateX(Math.PI / 2);
    const inst = new THREE.InstancedBufferGeometry();
    inst.setIndex(ringGeo.index);
    inst.setAttribute("position", ringGeo.attributes.position);
    inst.setAttribute("normal", ringGeo.attributes.normal);
    const hAt = new Float32Array(heroHalos.length * 4);
    const hCfg = new Float32Array(heroHalos.length * 4);
    heroHalos.forEach((h, i) => {
      hAt.set([h.x, h.y, h.z, h.r], i * 4);
      hCfg.set([h.tilt, h.color, i * 1.37, (i % 2 ? 1 : -1) * (.22 + (i % 3) * .08)], i * 4);
    });
    inst.setAttribute("hAt", new THREE.InstancedBufferAttribute(hAt, 4));
    inst.setAttribute("hCfg", new THREE.InstancedBufferAttribute(hCfg, 4));
    inst.instanceCount = heroHalos.length;
    keep(new THREE.Mesh(inst, new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, ...additive, side: THREE.DoubleSide, uniforms: airUniforms,
      vertexShader: `${airGlsl} in vec4 hAt, hCfg; out vec3 wp; out float ang, colId;
        void main(){
          vec3 p = position * hAt.w;
          float rot = clock * hCfg.w + hCfg.z;
          float c = cos(rot), s = sin(rot); p.xz = mat2(c, s, -s, c) * p.xz;
          float tc = cos(hCfg.x), ts = sin(hCfg.x); p.yz = mat2(tc, ts, -ts, tc) * p.yz;
          wp = hAt.xyz + p; ang = atan(position.z, position.x) + rot; colId = hCfg.y;
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.);
        }`,
      fragmentShader: `precision highp float; ${airGlsl} in vec3 wp; in float ang, colId; out vec4 o;
        void main(){
          float pulse = .55 + .45 * sin(ang * 6. - clock * 2.4);
          float seg = smoothstep(.18, .42, abs(fract(ang * 1.273) - .5));
          vec3 tint = colId < .5 ? vec3(.14, .92, 1.0) : colId < 1.5 ? vec3(1.0, .78, .38) : vec3(.22, .96, .78);
          float fade = 1. - airDepth(length(wp - eye), eye.y, wp.y) * .75;
          o = vec4(tint * (.22 + .78 * pulse * seg) * fade * smoothstep(20., 140., length(wp - eye)), 0.);
        }`,
    })), "Sky Rail skyline halos", 7);
  }

  // =========================================================================
  // 3. CURVED PARABOLIC ILLUMINATED GLASS SKY-BRIDGES CONNECTING MAJOR TOWERS
  // =========================================================================
  {
    const sbPos: number[] = [], sbUv: number[] = [], sbIdx: number[] = [];
    const tallOnes = placed.filter(p => p.h > 115 && Math.hypot(p.x - cx, p.z - cz) > 88);
    let bridges = 0;
    const segs = 10;
    for (let i = 0; i < tallOnes.length && bridges < (mobile ? 14 : 28); i++) {
      const p1 = tallOnes[i];
      for (let j = i + 1; j < tallOnes.length; j++) {
        const p2 = tallOnes[j], d = Math.hypot(p1.x - p2.x, p1.z - p2.z);
        if (d < 50 || d > 125) continue;
        const y = Math.min(p1.h, p2.h) * (.54 + (i % 3) * .12) + Math.min(p1.y, p2.y);
        if (line.some(lp => Math.hypot((p1.x + p2.x) * .5 - lp.x, (p1.z + p2.z) * .5 - lp.z) < 44 && Math.abs(y - lp.y) < 30)) continue;
        const dx = p2.x - p1.x, dz = p2.z - p1.z, nx = -dz / d * 2.3, nz = dx / d * 2.3;
        const archLift = Math.min(11, d * .09);
        const base = sbPos.length / 3;
        for (let k = 0; k <= segs; k++) {
          const u = k / segs, lift = Math.sin(u * Math.PI) * archLift;
          const x = p1.x + dx * u, z = p1.z + dz * u, yy = y + lift;
          const hHalf = 1.5 + .5 * Math.sin(u * Math.PI);
          sbPos.push(
            x - nx, yy - hHalf, z - nz,
            x + nx, yy - hHalf, z + nz,
            x + nx, yy + hHalf, z + nz,
            x - nx, yy + hHalf, z - nz,
          );
          sbUv.push(u, 0, u, 0, u, 1, u, 1);
        }
        for (let k = 0; k < segs; k++) {
          const r0 = base + k * 4, r1 = r0 + 4;
          for (const [q0, q1, q2, q3] of [[0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]) {
            sbIdx.push(r0 + q0, r0 + q1, r0 + q2, r0 + q0, r0 + q2, r0 + q3);
          }
        }
        bridges++; break;
      }
    }
    if (sbPos.length) {
      const sg = new THREE.BufferGeometry();
      sg.setAttribute("position", new THREE.Float32BufferAttribute(sbPos, 3));
      sg.setAttribute("uv", new THREE.Float32BufferAttribute(sbUv, 2));
      sg.setIndex(sbIdx);
      keep(new THREE.Mesh(sg, new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3, ...additive, side: THREE.DoubleSide, uniforms: airUniforms,
        vertexShader: "out vec3 wp; out vec2 u; void main(){ wp = position; u = uv; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }",
        fragmentShader: `precision highp float; ${airGlsl} in vec3 wp; in vec2 u; out vec4 o;
          void main(){
            float transit = .45 + .55 * pow(.5 + .5 * sin(u.x * 24. - clock * 4.2), 3.);
            float railEdge = exp(-u.y * 8.) + exp(-(1. - u.y) * 8.);
            vec3 c = mix(vec3(.14, .90, 1.0), vec3(1.0, .78, .42), .28) * (.32 + .65 * transit + .72 * railEdge) * (1. - airDepth(length(wp - eye), eye.y, wp.y));
            o = vec4(c, 0.);
          }`,
      })), "Sky Rail skybridges", 6);
    }
  }

  // =========================================================================
  // 4. VOLUMETRIC METROPOLIS SKY-BEAM, SKYLINE BEACONS & AURORA LIGHT-DOME
  // =========================================================================
  const beam = new THREE.CylinderGeometry(3.4, 24, 960, 28, 1, true);
  const beamMesh = keep(new THREE.Mesh(beam, new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, ...additive, side: THREE.DoubleSide, uniforms: airUniforms,
    vertexShader: "out vec2 u; out vec3 wp, wn; void main(){ u = uv; vec4 w = modelMatrix * vec4(position, 1.); wp = w.xyz; wn = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }",
    fragmentShader: `precision highp float; ${airGlsl} in vec2 u; in vec3 wp, wn; out vec4 o;
      void main(){ vec3 v = normalize(eye - wp); float edge = pow(abs(dot(normalize(wn), v)), 1.9);
        float rise = smoothstep(0., .12, u.y) * pow(1. - u.y, 1.75);
        float shimmer = .75 + .25 * sin(u.y * 28. - clock * 2.6);
        vec3 c = mix(vec3(.18, .90, 1.), vec3(.86, .96, 1.0), .35) * edge * rise * shimmer * .62 * (1. - airDepth(length(wp - eye), eye.y, wp.y) * .62);
        o = vec4(c, 0.); }`,
  })), "Sky Rail spire beam", 7);
  beamMesh.position.set(cx, 910, cz);

  // Sweeping futuristic volumetric sky-searchlights rising from the metropolis skyline
  {
    const slCount = mobile ? 6 : 10;
    const slGeo = new THREE.InstancedBufferGeometry();
    const cone = new THREE.CylinderGeometry(1.5, 25, 700, 14, 1, true).translate(0, 350, 0);
    slGeo.setIndex(cone.index); slGeo.setAttribute("position", cone.attributes.position); slGeo.setAttribute("normal", cone.attributes.normal); slGeo.setAttribute("uv", cone.attributes.uv);
    const slAt = new Float32Array(slCount * 4);
    for (let i = 0; i < slCount; i++) {
      const ang = (i / slCount) * Math.PI * 2 + .35, rad = 145 + (i % 3) * 115;
      slAt.set([cx + Math.cos(ang) * rad, 92 + (i % 3) * 48, cz + Math.sin(ang) * rad, i], i * 4);
    }
    slGeo.setAttribute("slAt", new THREE.InstancedBufferAttribute(slAt, 4));
    slGeo.instanceCount = slCount;
    keep(new THREE.Mesh(slGeo, new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, ...additive, side: THREE.DoubleSide, uniforms: airUniforms,
      vertexShader: `${airGlsl} in vec4 slAt; out vec2 u; out vec3 wp, wn; out float id;
        void main(){
          u = uv; id = slAt.w;
          float swayX = sin(clock * .24 + id * 1.9) * .16, swayZ = cos(clock * .19 + id * 2.7) * .16;
          vec3 p = position; p.x += p.y * swayX; p.z += p.y * swayZ;
          wp = slAt.xyz + p; wn = normal;
          gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.);
        }`,
      fragmentShader: `precision highp float; ${airGlsl} in vec2 u; in vec3 wp, wn; in float id; out vec4 o;
        void main(){
          vec3 v = normalize(eye - wp); float body = pow(abs(dot(normalize(wn), v)), 1.7);
          float rise = smoothstep(0., .08, u.y) * pow(1. - u.y, 1.9);
          vec3 tint = mod(id, 3.) < 1. ? vec3(.14, .88, 1.) : mod(id, 3.) < 2. ? vec3(.22, .96, .80) : vec3(1., .74, .40);
          o = vec4(tint * body * rise * .24 * (1. - airDepth(length(wp - eye), eye.y, wp.y) * .65), 0.);
        }`,
    })), "Sky Rail skyline beacons", 7);
  }

  // Soft volumetric atmospheric light-dome bathing the twilight sky above the skyline
  const dome = new THREE.SphereGeometry(660, 24, 16, 0, Math.PI * 2, 0, Math.PI * .52);
  const domeMesh = keep(new THREE.Mesh(dome, new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, ...additive, side: THREE.BackSide, uniforms: airUniforms,
    vertexShader: "out vec3 wp; out float h; void main(){ h = position.y / 660.; vec4 w = modelMatrix * vec4(position, 1.); wp = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }",
    fragmentShader: `precision highp float; ${airGlsl} in vec3 wp; in float h; out vec4 o;
      void main(){ float glow = pow(max(0., 1. - h), 3.4) * smoothstep(0., .06, h);
        vec3 c = mix(vec3(.16, .74, 1.0), vec3(.62, .42, 1.0), smoothstep(.08, .62, h)) * glow * .15 * (1. - airDepth(length(wp - eye), eye.y, wp.y) * .5);
        o = vec4(c, 0.); }`,
  })), "Sky Rail city dome", 4);
  domeMesh.position.set(cx, 12, cz);

  // =========================================================================
  // 5. LUMINOUS WATERFRONT MARINA PROMENADE, AVENUES & STREAKING AERIAL TRAFFIC
  // =========================================================================
  const streets = new THREE.PlaneGeometry(1260, 1260, 64, 64).rotateX(-Math.PI / 2);
  {
    const p = streets.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i) + cx, z = p.getZ(i) + cz; p.setXYZ(i, x, Math.max(.5, land.heightAt(x, z)) + .9, z); }
  }
  keep(new THREE.Mesh(streets, new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, ...additive, uniforms: airUniforms,
    vertexShader: "out vec3 wp; void main(){ wp = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }",
    fragmentShader: `precision highp float; ${airGlsl} in vec3 wp; out vec4 o; void main(){ vec2 p = wp.xz - vec2(${cx.toFixed(1)}, ${cz.toFixed(1)}); float r = length(p), a = atan(p.y, p.x); if (r > 610. || wp.y < 2.0) discard;
      float ring = abs(mod(r - 132., 96.) - 48.), road = smoothstep(9.5, 2.5, 48. - ring), av = smoothstep(.10, .035, abs(sin(a * 4.))) * step(58., r);
      float marinaOuter = exp(-pow((r - 530.) * .085, 2.)) * 1.15;
      float marinaInner = exp(-pow((r - 472.) * .10, 2.)) * .70;
      float piers = smoothstep(.06, .015, abs(sin(a * 12.))) * smoothstep(460., 545., r) * smoothstep(585., 530., r) * .95;
      float l = max(road, av), fade = smoothstep(610., 455., r);
      float cars = smoothstep(.56, .78, texture(noiseMap, av > road ? vec2(r * .014 - clock * .042, a * 9.) : vec2(a * r * .012 + clock * .042 * (fract(r * .01) < .5 ? 1. : -1.), r * .05)).b);
      vec3 c = mix(vec3(.20, .86, 1.0), vec3(1., .68, .30), .45) * l * (.22 + 1.15 * cars)
        + vec3(.14, .90, 1.0) * (marinaOuter + piers) + vec3(.18, .94, .78) * marinaInner + vec3(.18, .66, .92) * .042;
      c *= fade * (1. - airDepth(length(wp - eye), eye.y, wp.y)); o = vec4(c, 0.); }`,
  })), "Sky Rail streets", 3);

  // Dense multi-altitude luminous aerial vehicle light-streams weaving smoothly between skyscrapers!
  const lane: number[] = [], run: number[] = [];
  for (let i = 0; i < (mobile ? 620 : 1750); i++) {
    const far = rnd() < .36, l = Math.floor(rnd() * 9);
    lane.push(far ? 310 + l * 38 : 96 + l * 22, far ? 64 + l * 30 : 52 + l * 46, rnd() * 6.283);
    run.push((l % 2 ? 1 : -1) * (far ? .042 : .098) * (.82 + rnd() * .36));
  }
  const traffic = new THREE.InstancedBufferGeometry();
  traffic.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  traffic.setIndex([0, 1, 2, 0, 2, 3]);
  traffic.setAttribute("lane", new THREE.InstancedBufferAttribute(new Float32Array(lane), 3));
  traffic.setAttribute("run", new THREE.InstancedBufferAttribute(new Float32Array(run), 1));
  traffic.instanceCount = run.length;
  const scale = { value: 900 };
  keep(new THREE.Mesh(traffic, new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, ...additive, side: THREE.DoubleSide, uniforms: { ...airUniforms, scale },
    vertexShader: `${airGlsl} in vec3 lane; in float run; uniform float scale; out vec2 q; out vec3 tint;
      void main(){
        float a = lane.z + clock * run, R = lane.x;
        vec3 p = vec3(${cx.toFixed(1)} + cos(a) * R, lane.y + 8. + sin(a * 3. + R) * 7., ${cz.toFixed(1)} + sin(a) * R);
        vec3 vel = normalize(vec3(-sin(a), 0., cos(a))) * sign(run);
        vec3 v = normalize(eye - p), side = normalize(cross(vel, v) + 1e-5);
        float d = length(eye - p);
        float w = max(.78, d * .0023), len = 10. + 16. * abs(run) * 10.;
        q = position.xy;
        vec3 wp = p + side * q.x * w + vel * q.y * len;
        tint = (run > 0. ? vec3(.28, .92, 1.0) : vec3(1.0, .58, .26)) * (1. - airDepth(d, eye.y, p.y)) * smoothstep(26., 150., d);
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.);
      }`,
    fragmentShader: "precision highp float; in vec2 q; in vec3 tint; out vec4 o; void main(){ float trail = smoothstep(-1., .86, q.y) * smoothstep(1., .72, q.y); float core = exp(-q.x * q.x * 8.5); o = vec4(tint * core * trail * 1.6, 0.); }",
  })), "Sky Rail traffic", 6);

  // =========================================================================
  // 6. LIVE HOLOGRAPHIC MARKET QUOTE RINGS ORBITING THE HYPER-SPIRE
  //    (High-contrast obsidian hologram glass ribbon + radiant gold/cyan/neon typography + HDR multi-tap glow!)
  // =========================================================================
  const canvas = document.createElement("canvas");
  canvas.width = mobile ? 2048 : 4096;
  canvas.height = mobile ? 256 : 384;
  const ctx = canvas.getContext("2d")!, tape = new THREE.CanvasTexture(canvas);
  tape.colorSpace = THREE.SRGBColorSpace; tape.wrapS = THREE.RepeatWrapping; tape.anisotropy = 8; gone.push(() => tape.dispose());
  const drawPill = (x: number, y: number, w: number, h: number, r: number) => {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
  };
  let told = "";
  const quotes = (list: CityQuote[]) => {
    const key = JSON.stringify(list); if (key === told) return; told = key;
    const { width: W, height: H } = canvas, sc = H / 384;
    const usable = list.filter(q => q.value != null);
    const n = Math.max(1, Math.min(mobile ? 3 : 5, usable.length)), step = W / n;
    ctx.clearRect(0, 0, W, H);
    ctx.textBaseline = "middle";
    usable.slice(0, n).forEach((q, i) => {
      const up = (q.change ?? 0) >= 0;
      const x0 = i * step, pad = 42 * sc;
      // Vivid directional neon accent palette (KR: rose-red up / electric-blue down; US: neon-mint up / rose-red down)
      const accent = q.us ? (up ? "#00ffaa" : "#ff4570") : (up ? "#ff4570" : "#34c8ff");
      const accentFill = q.us ? (up ? "rgba(0, 245, 160, 0.28)" : "rgba(255, 58, 108, 0.30)") : (up ? "rgba(255, 58, 108, 0.30)" : "rgba(42, 186, 255, 0.30)");

      // Glowing vertical neon slot divider bar on left of each index panel
      ctx.save();
      ctx.shadowColor = accent; ctx.shadowBlur = 24 * sc;
      ctx.fillStyle = accent;
      ctx.fillRect(x0 + 18 * sc, 56 * sc, 10 * sc, H - 112 * sc);
      ctx.restore();

      const x = x0 + pad + 12 * sc;
      // 1) Radiant Cyber-Gold Index Name with crisp dark outline + controlled neon glow (zero white blowout!)
      ctx.save();
      ctx.font = `800 ${Math.round(82 * sc)}px Pretendard, 'Noto Sans KR', sans-serif`;
      ctx.lineJoin = "round"; ctx.lineWidth = 10 * sc; ctx.strokeStyle = "rgba(2, 8, 20, 0.96)";
      ctx.strokeText(q.label, x, 96 * sc, step - 110 * sc);
      ctx.shadowColor = "rgba(255, 190, 42, 0.85)"; ctx.shadowBlur = 14 * sc;
      ctx.fillStyle = "#ffd658";
      ctx.fillText(q.label, x, 96 * sc, step - 110 * sc);
      ctx.restore();

      // 2) Crisp Brilliant Ice-White Index Value with tight electric-cyan neon rim!
      const valText = q.value!.toLocaleString("en-US", { maximumFractionDigits: 2 });
      ctx.save();
      ctx.font = `900 ${Math.round(142 * sc)}px 'JetBrains Mono', Pretendard, monospace`;
      ctx.lineJoin = "round"; ctx.lineWidth = 12 * sc; ctx.strokeStyle = "rgba(2, 8, 22, 0.98)";
      ctx.strokeText(valText, x, 248 * sc, step * .56);
      ctx.shadowColor = "rgba(38, 218, 255, 0.90)"; ctx.shadowBlur = 18 * sc;
      ctx.fillStyle = "#f2fcff";
      ctx.fillText(valText, x, 248 * sc, step * .56);
      ctx.restore();

      // 3) High-Contrast Luminous Neon Change % Pill Badge
      const chgText = `${up ? "▲" : "▼"} ${Math.abs(q.change ?? 0).toFixed(2)}%`;
      const pillX = x0 + step * .615, pillW = step * .345, pillH = 112 * sc, pillY = 248 * sc - pillH * .5;
      ctx.save();
      drawPill(pillX, pillY, pillW, pillH, 24 * sc);
      ctx.fillStyle = accentFill; ctx.fill();
      ctx.shadowColor = accent; ctx.shadowBlur = 16 * sc;
      ctx.lineWidth = 5 * sc; ctx.strokeStyle = accent; ctx.stroke();
      ctx.font = `800 ${Math.round(76 * sc)}px 'JetBrains Mono', Pretendard, monospace`;
      ctx.textAlign = "center";
      ctx.lineWidth = 8 * sc; ctx.strokeStyle = "rgba(2, 8, 20, 0.96)";
      ctx.strokeText(chgText, pillX + pillW * .5, 250 * sc, pillW - 28 * sc);
      ctx.fillStyle = "#ffffff";
      ctx.fillText(chgText, pillX + pillW * .5, 250 * sc, pillW - 28 * sc);
      ctx.restore();
    });
    tape.needsUpdate = true;
  };
  for (const [r, y, h, spd, turns] of [[124, 248, 28, -.015, 2], [132, 340, 26, .013, 2], [108, 424, 24, -.017, 1]]) {
    const m = keep(new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 96, 1, true), new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, transparent: true, depthWrite: false, side: THREE.DoubleSide, premultipliedAlpha: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { ...airUniforms, tape: { value: tape }, speed: { value: spd }, turns: { value: turns } },
      vertexShader: "out vec2 u; out vec3 wp; void main(){ u = uv; vec4 w = modelMatrix * vec4(position, 1.); wp = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }",
      fragmentShader: `precision highp float; ${airGlsl} uniform sampler2D tape; uniform float speed, turns; in vec2 u; in vec3 wp; out vec4 o;
        void main(){
          float x = gl_FrontFacing ? u.x : 1. - u.x;
          vec2 uvT = vec2(x * turns + clock * speed, u.y);
          vec4 tC = texture(tape, uvT);
          // Tight 4-tap neon glow halo keeping every character razor-sharp without white washout!
          vec2 px = vec2(.0006, .011);
          vec4 gSum = texture(tape, uvT + vec2(px.x, 0.)) + texture(tape, uvT - vec2(px.x, 0.))
                    + texture(tape, uvT + vec2(0., px.y)) + texture(tape, uvT - vec2(0., px.y));
          vec3 textHalo = (gSum.rgb * gSum.a) * .22;
          // Deep obsidian-sapphire frosted hologram glass ribbon backing + faint back-face so opposite side never muddies front text!
          float scan = .90 + .10 * sin(u.y * 120. - clock * 6.);
          float rimOuter = exp(-u.y * 52.) + exp(-(1. - u.y) * 52.);
          float rimInner = exp(-abs(u.y - .055) * 90.) + exp(-abs(u.y - .945) * 90.);
          float dist = length(wp - eye);
          float faceVis = gl_FrontFacing ? 1. : .18;
          float vis = faceVis * (1. - airDepth(dist, eye.y, wp.y) * .80) * smoothstep(16., 52., dist);
          float bgAlpha = (.84 * smoothstep(0., .06, u.y) * smoothstep(1., .94, u.y)) * vis;
          vec3 bgCol = vec3(.006, .018, .046) * scan;
          // Crisp luminous cyan & cyber-gold hologram border rails
          vec3 borderGlow = (vec3(.14, .88, 1.0) * rimOuter * 1.45 + vec3(1.0, .78, .32) * rimInner * .85) * vis;
          // Saturated HDR emissive typography core + controlled neon bloom halo
          vec3 textCore = tC.rgb * tC.a * 1.48 * vis;
          vec3 col = bgCol * bgAlpha + textCore + textHalo * .65 * vis + borderGlow;
          float outAlpha = clamp(bgAlpha + tC.a * .96 * vis + rimOuter * .80 * vis, 0., .96);
          o = vec4(col, outAlpha);
        }`,
    })), "Sky Rail quotes", 8);
    m.position.set(cx, y, cz);
  }
  // =========================================================================
  // 7. MARKET FIREWORKS: the day's KOSPI in the sky over the towers (red and gold rising, blue and silver falling)
  // =========================================================================
  const mood = { value: 0 };
  {
    const bursts = mobile ? 7 : 12, sparks = mobile ? 170 : 300, seedAt: number[] = [];
    for (let b = 0; b < bursts; b++) for (let k = 0; k < sparks; k++) seedAt.push(b, k / sparks, rnd(), rnd());
    const fw = new THREE.BufferGeometry();
    fw.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(seedAt.length / 4 * 3), 3));
    fw.setAttribute("spark", new THREE.Float32BufferAttribute(seedAt, 4));
    keep(new THREE.Points(fw, new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, ...additive, uniforms: { ...airUniforms, scale, mood },
      vertexShader: `${airGlsl} in vec4 spark; uniform float scale, mood; out vec3 tint; out float life;
        float h(float n){ return fract(sin(n * 91.345) * 47453.13); }
        void main(){
          float b = spark.x, period = 5.6 + h(b) * 3.;
          float cycle = floor((clock + h(b + 3.) * period) / period), t = mod(clock + h(b + 3.) * period, period);
          float k = b * 17. + cycle * 3.1;
          vec3 c = vec3(${cx.toFixed(1)} + (h(k) - .5) * 900., 330. + h(k + 1.) * 260., ${cz.toFixed(1)} + (h(k + 2.) - .5) * 900.);
          // A shell rises, then bursts into a sphere of sparks that droop and fade.
          float rise = 1.2, u = t - rise;
          float th = spark.y * 6.2831853 * 13.7, ph = acos(1. - 2. * fract(spark.y * 7.13 + spark.z * .1));
          vec3 dir = vec3(sin(ph) * cos(th), cos(ph), sin(ph) * sin(th));
          float r = (52. + 30. * h(k + 4.)) * (1. - exp(-max(u, 0.) * 1.9)) * (.86 + .14 * spark.w);
          vec3 p = u < 0. ? c - vec3(0., (1. - t / rise) * 220., 0.) + dir * 2. * spark.w : c + dir * r - vec3(0., 9. * u * u, 0.);
          life = u < 0. ? step(spark.y, .03) : max(0., 1. - u / 2.6) * (.6 + .4 * sin(u * 30. + spark.z * 40.)) ;
          float up = step(0., mood), pick = h(k + 5.);
          vec3 a = up > .5 ? vec3(1., .22, .26) : vec3(.20, .48, 1.), g = up > .5 ? vec3(1., .78, .36) : vec3(.80, .90, 1.);
          tint = mix(a, g, step(.6, spark.w * .7 + pick * .3)) * (1. - airDepth(length(p - eye), eye.y, p.y));
          vec4 vp = viewMatrix * vec4(p, 1.); gl_Position = projectionMatrix * vp;
          gl_PointSize = clamp(scale * 4.2 / -vp.z, 2., 14.);
        }`,
      fragmentShader: "precision highp float; in vec3 tint; in float life; out vec4 o; void main(){ vec2 q = gl_PointCoord * 2. - 1.; float d = dot(q, q); if (d > 1. || life <= 0.) discard; o = vec4(tint * life * exp(-d * 2.6) * 5.5, 0.); }",
    })), "Sky Rail market fireworks", 9);
  }
  return {
    select,
    quotes(list: CityQuote[]) { quotes(list); const k = list.find(q => q.label === "KOSPI"); if (k?.change != null) mood.value = k.change; },
    show(on: boolean) { for (const m of parts) m.visible = on; },
    update(height: number, fov: number) { scale.value = height / (2 * Math.tan(fov * Math.PI / 360)); },
    dispose() { gone.forEach(f => f()); },
  };
}
