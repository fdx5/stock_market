import { fireworks } from "./fireworks";
import * as THREE from "three";
import { airGlsl, airUniforms } from "./air";
import type { Land } from "./land";
import { pointAt, routeLength } from "./route";
import { surfaceGlsl, surfaceUniforms } from "./surface";

/** Waterfront financial district. The podium, towers and skylobbies share an instanced shell. */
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

  // Four segments per corner, with setbacks modelled as separate occupied volumes.
  const sides = 16, rows = 1, pos: number[] = [], idx: number[] = [];
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= sides; i++) pos.push(i / sides, j / rows, 0);
  for (let j = 0; j < rows; j++) for (let i = 0; i < sides; i++) { const k = j * (sides + 1) + i, m = k + sides + 1; idx.push(k, m, k + 1, k + 1, m, m + 1); }
  const top = pos.length / 3;
  // A perimeter parapet and recessed roof deck.
  for (let row = 0; row < 3; row++) {
    for (let i = 0; i <= sides; i++) pos.push(i / sides, 1, [1, 1.12, 1.22][row]);
    if (row < 2) for (let i = 0; i < sides; i++) {
      const a = top + row * (sides + 1) + i, b = a + sides + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const inner = top + 2 * (sides + 1), center = inner + sides + 1;
  pos.push(0, 1, 2);
  for (let i = 0; i < sides; i++) idx.push(inner + i, center, inner + i + 1);
  // Close the underside of the cantilevered observation decks.
  const underside = pos.length / 3;
  for (let i = 0; i <= sides; i++) pos.push(i / sides, 0, 3);
  pos.push(0, 0, 4);
  for (let i = 0; i < sides; i++) idx.push(underside+i, underside+i+1, underside+sides+1);
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);

  const a: number[] = [], b: number[] = [], c: number[] = [];
  const placed: { x: number; z: number; r: number; h: number; y: number }[] = [];
  const heroHalos: { x: number; y: number; z: number; r: number; tilt: number; color: number }[] = [];

  // 0 chamfered office, 1 curved glass, 2 oval hotel, 3 cut-corner residential.
  // The last form component selects regular glazing, landmark fins or a louvred mechanical floor.
  const tower = (x: number, z: number, w: number, d: number, h: number, yaw: number, arch: number, main = false) => {
    const y = land.heightAt(x, z) - 3, id = rnd();
    const put = (floor: number, roof: number, width: number, depth: number, shift = 0, style = 0, outline = arch) => {
      const offset = shift * w;
      a.push(x + Math.cos(yaw)*offset, y + floor, z + Math.sin(yaw)*offset, roof - floor);
      b.push(w*width, d*depth, yaw, style);
      c.push(outline, id);
    };
    if (main) {
      // A pair of independent piers, a public concourse, double-height skybridges
      // and a rooftop observatory. The void between them stays open to the sky.
      put(0, 54, 1.06, 1.16, 0, 1, 1);
      for (const sign of [-1, 1]) {
        put(53, 255, .39, 1, sign*.285, 1);
        put(254, 451, .36, .86, sign*.285, 1);
        put(450, 502, .33, .79, sign*.285, 1);
      }
      put(164, 182, .32, .75, 0, 1);
      put(301, 324, .36, .68, 0, 1);
      put(447, 468, 1.04, 1.04, 0, 1, 1);
      put(500, h, .91, .91, 0, 1, 1);
      put(h-.5, h+5, .42, .51, 0, 2);
      return;
    }
    const base = Math.min(26, h*.21), top = h - Math.min(2+4*id, h*.08);
    const rooftop = id < .32 ? 0 : 2;
    put(0, base, 1, 1, 0, 0, 0);
    if (arch === 0 || h < 62) {
      put(base-.5, id<.41 ? h : top, .91, .89);
      if (id>=.41) put(top-.5, h, .46, .51, .15, 2);
    } else if (arch === 1) {
      // Recessed transfer floor below a gently overhanging panoramic restaurant.
      put(base-.5, h*.78, .88, .91);
      put(h*.78-.4, h*.83, .73, .77, 0, 2);
      put(h*.83-.4, top, .93, .95);
      put(top-.5, h, .54, .56, -.085, rooftop);
    } else if (arch === 2) {
      put(base-.4, h, .94, .94);
    } else {
      const sign = id < .5 ? -1 : 1;
      put(base-.4, h*.49, .95, .93);
      put(h*.49-.4, h*.79, .83, .84, sign*.055);
      put(h*.79-.4, top, .69, .74, sign*.114);
      put(top-.5, h, .41, .38, sign*.164, rooftop);
    }
  };
  tower(cx, cz, 112, 68, 515, 1.02, 0, true);
  placed.push({ x: cx, z: cz, r: 74, h: 515, y: land.heightAt(cx, cz) });
  heroHalos.push({ x: cx, y: land.heightAt(cx, cz) + 456, z: cz, r: 75, tilt: .035, color: 1 });

  for (let tries = 0; tries < 6400 && placed.length < (mobile ? 250 : 470); tries++) {
    const r = 82 + 495 * Math.sqrt(rnd()), an = rnd() * Math.PI * 2, x = cx + Math.cos(an) * r, z = cz + Math.sin(an) * r, ground = land.heightAt(x, z);
    if (ground < 3 || ground > 32) continue;
    if (Math.abs(Math.sin(an * 4)) < .09 || Math.abs((r - 132) % 96 - 48) > 41) continue;
    const w = 28 + rnd()*26, d = 24 + rnd()*18;
    const half = Math.hypot(w, d) / 2;
    if (placed.some(p => Math.hypot(p.x - x, p.z - z) < p.r + half + 3)) continue;
    let h = r < 185 ? 85 + rnd() * 120 : r < 285 ? 88 + rnd() * 98 : (105 + rnd() ** 2 * 290) * Math.exp(-(((r - 280) / 345) ** 2)) + 32;
    for (const p of line) {
      const gap = Math.hypot(p.x - x, p.z - z) - half;
      if (gap < 40) h = Math.min(h, p.y - ground - 36); else if (gap < 68 && r > 190) h = Math.min(h, p.y - ground + 58);
    }
    if (h < 22) continue;
    // Neighbouring blocks share a street axis. Fewer tall buildings at the waterfront.
    const arch = Math.floor(rnd() * 4);
    const yaw = Math.round(an * 6 / Math.PI) * Math.PI / 6 + (rnd() < .5 ? 0 : Math.PI/2);
    h = Math.min(h, Math.min(w,d)*(7.8+4.25*rnd())) * (r > 422 ? .62 + .38*rnd() : 1);
    tower(x, z, w, d, h, yaw, arch);
    placed.push({ x, z, r: half, h, y: ground });
    // Crown floating luminous orbital rings around select tall marquee towers!
    if (h > 205 && heroHalos.length < (mobile ? 4 : 6) && r > 130) {
      heroHalos.push({ x, y: ground + h * .82, z, r: Math.max(w, d) * .68 + 6, tilt: (rnd() - .5) * .32, color: heroHalos.length % 3 });
    }
  }
  // Keep the merged draw, but submit only the sections inside the lens.
  // Each volume is culled separately, including the overhanging observation decks.
  const source = [a, b, c];
  const buffers = source.map((data, i) => {
    const attribute = new THREE.InstancedBufferAttribute(new Float32Array(data), i === 2 ? 2 : 4);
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
          const data = source[j], k = i * buffers[j].itemSize;
          if (j === 2) buffers[j].setXY(count,data[k],data[k+1]);
          else buffers[j].setXYZW(count, data[k], data[k+1], data[k+2], data[k+3]);
        }
      }
      count++;
    }
    if (changed) for (const attr of buffers) {
      attr.clearUpdateRanges(); attr.addUpdateRange(0, count * attr.itemSize); attr.needsUpdate = true;
    }
    g.instanceCount = count;
  }

  keep(new THREE.Mesh(g, new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, side: THREE.DoubleSide, uniforms: surfaceUniforms(),
    vertexShader: `precision highp float; ${airGlsl} in vec4 at, form; in vec2 cut; out vec3 wp; flat out vec4 seeds; out vec3 face; out float up, cap, seam; flat out float tall; out vec2 plan;
      void main(){
        float quarter = floor(position.x*4.);
        float j = position.x*16. - quarter*4.;
        float bevel = cut.x < .5 ? .105 : cut.x < 1.5 ? .49 : cut.x < 2.5 ? .91 : .26;
        float inset = cut.x < .5 || cut.x > 2.5 ? .5 : .293;
        vec2 corner = j < .5 ? vec2(1.,0.) : j < 1.5 ? vec2(1.,1.-bevel)
                    : j < 2.5 ? vec2(1.-bevel*inset) : vec2(1.-bevel,1.);
        float angle = quarter*1.57079633;
        vec2 o = mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*corner;
        bool bottom = position.z >= 3.;
        float radius = bottom ? 4.-position.z : 1.-max(0.,position.z-1.);
        plan = o*radius;
        vec2 p = plan*.5*form.xy;
        float cs = cos(form.z), sn = sin(form.z);
        p = mat2(cs,sn,-sn,cs)*p;
        float recess = bottom ? 0. : smoothstep(1.12,1.22,position.z)*min(.65,form.x*.034);
        up = position.y*at.w;
        wp = vec3(at.x+p.x,at.y+up-recess,at.z+p.y);
        seeds = vec4(cut.y,form.w,cut.x,at.w); cap = position.z; tall = at.w;
        seam = j == 2. ? 1. : j == 0. ? 0. : .72;
        // Match the window count to the physical length of each side.
        vec2 dims = mod(quarter,2.) < .5 ? form.yx : form.xy;
        float halfRound = bevel*length(form.xy)*.265;
        float run = j < .5 ? 0. : .5*dims.x*(1.-bevel) + (j-1.)*halfRound;
        float span = .5*(dims.x+dims.y)*(1.-bevel) + 2.*halfRound;
        float count = max(4.,floor(span/1.65));
        face = vec3((quarter+run/span)*count,wp.y,4.*count);
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.);
      }`,
    fragmentShader: `precision highp float; ${airGlsl}${surfaceGlsl} in vec3 wp; flat in vec4 seeds; in vec3 face; in float up, cap, seam; flat in float tall; in vec2 plan; out vec4 o;
      float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      void main(){
        vec3 v = normalize(eye - wp), n = normalize(cross(dFdx(wp), dFdy(wp)));
        if (dot(n, v) < 0.) n = -n;
        float dist = length(wp - eye);
        float arch = seeds.z;
        if (cap > .5){
          if (cap > 2.5) { o = vec4(throughAir(vec3(.034,.056,.089),wp),1.); return; }
          float r = 2. - cap, aa = min(.12, fwidth(r));
          vec3 roof = surface(n, v, vec3(.055, .095, .14), .17, .68, 1.);
          vec3 strip = seeds.x < .55 ? vec3(.22, .74, 1.) : vec3(1., .67, .28);
          float rim = 1. - smoothstep(.016, .028 + aa, abs(r - .906));
          vec2 panel = abs(fract(plan*vec2(4.,7.))-.5);
          float detail = 1.-smoothstep(.026,.13,aa);
          float joints = smoothstep(.38,.49,max(panel.x,panel.y));
          float border = max(abs(plan.x),abs(plan.y));
          if (seeds.y>1.5) {
            // Two banks of roof fans separated by a service walkway.
            vec2 uv = vec2(abs(plan.x)-.35,abs(plan.y)-.31);
            float fan = length(uv);
            roof *= .54+.35*joints;
            roof = mix(roof,vec3(.022,.042,.061)+.042*step(.5,fract(fan*21.)),(1.-smoothstep(.19,.24,fan))*detail);
          } else if (arch>1.5 && arch<2.5) {
            // Round atrium with a luminous inner ring and radial metal ribs.
            float hub = length(plan);
            float ribs = smoothstep(.94,1.,cos(atan(plan.x,plan.y)*16.));
            roof += strip*(.12+.26*ribs*detail)*(1.-smoothstep(.55,.63,hub));
            roof += strip*(1.-smoothstep(.014,.045+aa,abs(hub-.57)))*.51;
          } else {
            float garden = smoothstep(.38,.57,border)*(1.-smoothstep(.68,.76,border));
            float leaves = texture(noiseMap,wp.xz*.061).g;
            roof = mix(roof,vec3(.02,.145,.104)*(.62+leaves),garden*step(.38,seeds.x));
            roof *= 1.-.4*joints*detail;
          }
          roof += strip*rim*(seeds.y>1.5 ? .16 : .66);
          o = vec4(throughAir(roof, wp), 1.); return;
        }
        if (seeds.y > 1.5){
          vec3 casing = surface(n,v,vec3(.13,.16,.22),.32,.64,1.);
          float grille = .5+.5*cos(up*5.);
          float slot = 1.-smoothstep(.32,.48,abs(fract(face.x*.43)-.5));
          vec3 lamp = mix(vec3(.26,.68,.92),vec3(1.,.66,.32),step(.53,seeds.x));
          o = vec4(throughAir(casing*(.55+.36*grille)+lamp*slot*.078,wp),1.); return;
        }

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

        // Diagrid cladding on the oval hotels.
        float diag = 0.;
        if (tall > 105. && arch > 1.5 && arch < 2.5) {
          float d1 = abs(fract(face.x * .14 + up * .034) - .5);
          float d2 = abs(fract(face.x * .14 - up * .034) - .5);
          diag = (1.-smoothstep(.012,.042,min(d1,d2))) * (1. - blur * .68);
        }
        // Project the eye ray behind the glazing. Slabs, partitions and a strip
        // of ceiling light occlude one another as the train passes each office.
        float depthGrad = .66 + .34 * (1. - smoothstep(.12, 1., f.y));
        if (dist < 420. && blur < .95) {
          vec3 tangent = normalize(vec3(n.z, 0., -n.x));
          vec2 ray = vec2(dot(v, tangent), v.y) / max(.22, dot(n, v));
          vec2 room = f - ray * vec2(.54, .46);
          float slab = smoothstep(.68, .83, room.y);
          float divider = smoothstep(.39, .52, abs(room.x - .5));
          float lamp = 1. - smoothstep(.035,.105,abs(room.y - .78));
          float shade = mix(1., .48, divider) * (1. - .52 * slab) + lamp * .75;
          depthGrad *= mix(shade, 1., max(blur, smoothstep(200.,420.,dist)));
        }
        vec3 c = mix(titanium, glass, mix(pane, .86, blur));
        c *= mix(vec3(.71,.84,.99),vec3(1.,.86,.75),smoothstep(.34,.83,seeds.x));
        c *= .73+.21*smoothstep(.02,.74,up/tall);
        c = mix(c, surface(n, v, vec3(.30, .35, .44), .18, .90, 1.), diag * .80);
        c += tint * lit * (.92 + .42 * cosmic) * depthGrad;

        // Recessed aluminium floor edges and shadowed balcony rails.
        vec3 neon = seeds.x < .36 ? vec3(.17,.81,1.) : seeds.x < .68 ? vec3(1.,.63,.27)
                  : seeds.x < .85 ? vec3(.16,.92,.75) : vec3(.67,.45,1.);
        float resolved = 1.-blur;
        float slabEdge = (1.-smoothstep(.024,.08+w.y,min(f.y,1.-f.y)))*resolved;
        float fins = (1.-smoothstep(.016,.045+w.x*.3,abs(fract(face.x*.25)-.5)))*resolved;
        float edge = smoothstep(.84,.996,seam);
        c += skyLobby*pane*(.30*neon + .24*tint);
        c += (titanium+.07)*slabEdge*(arch>2.5 ? .88 : .30);
        c += (titanium+.10)*fins*(arch<1.5 ? .86 : .24);
        if (arch>2.5) c *= 1.-.32*resolved*smoothstep(.76,.94,f.y);
        float trim = 1.-smoothstep(.18,.52+min(.9,fwidth(up)),abs(tall-up-1.4));
        c += neon*(trim*.85+edge*(.13+.42*step(.55,kind)));
        if (seeds.y > .5) {
          vec3 pearl = mix(vec3(.15,.79,1.),vec3(1.,.64,.29),smoothstep(280.,495.,wp.y));
          c += pearl*(.72*fins+1.12*edge+.86*trim+.4*step(tall,26.)*pane);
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
        if (festival.w > 0.) {
          vec3 dl = festival.xyz - wp;
          float sheen = max(dot(reflect(-v, n), normalize(dl)), 0.);
          c += festivalHue * festival.w * (.14 + 1.7 * pow(sheen, 18.)) / (1. + dot(dl, dl) * .000015);
        }
        o = vec4(throughAir(c, wp), 1.);
      }`,
  })), "Sky Rail city");

  // =========================================================================
  // 2. FLOATING HOLOGRAPHIC ORBITAL HALO RINGS AROUND OBSERVATORY & HERO TOWERS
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
          o = vec4(tint * (.11 + .42 * pulse * seg) * fade * smoothstep(20., 140., length(wp - eye)), 0.);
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
        // Test the full span, including the rise of the middle span, against the train.
        if (line.some(lp => {
          const u = THREE.MathUtils.clamp(((lp.x-p1.x)*(p2.x-p1.x)+(lp.z-p1.z)*(p2.z-p1.z))/(d*d),0,1);
          return Math.abs(y-lp.y)<44 && Math.hypot(p1.x+(p2.x-p1.x)*u-lp.x,p1.z+(p2.z-p1.z)*u-lp.z)<42;
        })) continue;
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
          const r0 = base + k * 4;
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
        glslVersion: THREE.GLSL3, side: THREE.DoubleSide, uniforms: airUniforms,
        vertexShader: "out vec3 wp; out vec2 u; void main(){ wp = position; u = uv; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }",
        fragmentShader: `precision highp float; ${airGlsl} in vec3 wp; in vec2 u; out vec4 o;
          void main(){
            vec3 n = normalize(cross(dFdx(wp),dFdy(wp)));
            float glazing = 1.-smoothstep(.52,.82,abs(n.y));
            float beam = 1.-smoothstep(.028,.10,abs(fract(u.x*26.)-.5));
            float strip = 1.-smoothstep(.035,.12,abs(abs(u.y-.5)-.38));
            float light = .56+.34*sin(floor(u.x*26.)*5.9);
            vec3 titanium = vec3(.059,.11,.18)+skyLight(n)*.44;
            vec3 glass = mix(vec3(.03,.16,.25),vec3(.56,.40,.19),light);
            vec3 c = mix(titanium,glass,glazing*(1.-beam));
            c += vec3(.22,.86,1.)*strip*glazing;
            o = vec4(throughAir(c,wp),1.);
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
        vec3 c = mix(vec3(.18, .90, 1.), vec3(.86, .96, 1.0), .35) * edge * rise * shimmer * .25 * (1. - airDepth(length(wp - eye), eye.y, wp.y) * .62);
        o = vec4(c, 0.); }`,
  })), "Sky Rail observatory beam", 7);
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
          o = vec4(tint * body * rise * .097 * (1. - airDepth(length(wp - eye), eye.y, wp.y) * .65), 0.);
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
  // 6. LIVE HOLOGRAPHIC MARKET QUOTE RINGS AROUND THE TWIN TOWERS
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
  let told = "", hasQuotes = false;
  const ribbons = new Set<THREE.Object3D>();
  const quotes = (list: CityQuote[]) => {
    const key = JSON.stringify(list); if (key === told) return; told = key;
    const { width: W, height: H } = canvas, sc = H / 384;
    const usable = list.filter(q => q.value != null);
    hasQuotes = usable.length > 0;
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
    ribbons.add(m);
    m.position.set(cx, y, cz);
  }
  // =========================================================================
  // 7. MARKET FIREWORKS: the day's KOSPI in the sky over the towers (red and gold rising, blue and silver falling)
  // =========================================================================
  const display = fireworks(mobile, cx, cz);
  keep(display.mesh, "Sky Rail market fireworks", 9);
  return {
    select,
    quotes(list: CityQuote[]) { quotes(list); const k = list.find(q => q.label === "KOSPI"); if (k?.change != null) display.mood.value = k.change; },
    show(on: boolean) { for (const m of parts) m.visible = on && (hasQuotes || !ribbons.has(m)); },
    update(height: number, fov: number, time: number) { display.update(time); scale.value = height / (2 * Math.tan(fov * Math.PI / 360)); },
    dispose() { gone.forEach(f => f()); },
  };
}
