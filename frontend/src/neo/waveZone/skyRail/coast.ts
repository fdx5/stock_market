import { visibleInstances } from "./visibleInstances";
import * as THREE from "three";
import { airGlsl, airUniforms } from "./air";
import type { Land } from "./land";
import { Builder, builtMaterial, type Finish } from "./surface";

const masonry: Finish = { color: [.42, .44, .46], rough: .72, metal: .05 };
const iron: Finish = { color: [.06, .07, .09], rough: .34, metal: .78 };
const additive = { transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor } as const;

/** Modern Nordic architectural fjord villas, harbour lamps with water light trails, and coastal lighthouse. */
export function buildCoast(scene: THREE.Scene, land: Land, mobile: boolean) {
  const gone: (() => void)[] = [], keep = (m: THREE.Mesh | THREE.Points, name: string, order = 0) => { m.name = name; m.frustumCulled = false; m.renderOrder = order; scene.add(m); gone.push(() => { scene.remove(m); m.geometry.dispose(); (m.material as THREE.Material).dispose(); }); };

  // ---- Modern Nordic Architectural Timber & Glass Fjord Villas (replacing plain boxes!) ----
  const lamps = land.lamps, n = lamps.length / 3;
  const villa = new Builder();
  const timber: Finish = { color: [.16, .10, .068], rough: .64, metal: .04 };
  const slateRoof: Finish = { color: [.08, .095, .125], rough: .38, metal: .42 };
  const snowCap: Finish = { color: [.78, .85, .94], rough: .78, metal: .02 };
  const stonePlinth: Finish = { color: [.18, .20, .23], rough: .78, metal: .06 };
  const warmGlass: Finish = { color: [1, .68, .32], rough: .25, metal: .15, glow: 2.35 };
  const deckGlow: Finish = { color: [1, .76, .42], rough: .4, metal: 0, glow: 1.4 };

  // Grounded stone plinth & cantilevered timber terrace deck
  villa.box(stonePlinth, 0, -1.35, 0, 5.8, 2.7, 8.2);
  villa.box(timber, 0, .14, .4, 6.8, .28, 9.6);
  villa.box(deckGlow, 0, .02, 5.18, 6.6, .08, .06);
  // Main architectural timber body + dark titanium mullion ribs
  villa.box(timber, 0, 1.72, -.2, 5.4, 3.0, 7.2);
  for (const s of [-1, 1]) {
    villa.box(iron, s * 2.74, 1.72, 3.4, .14, 3.05, .14);
    villa.box(iron, s * 2.74, 1.72, -3.8, .14, 3.05, .14);
    villa.box(iron, s * 2.74, 1.72, -.2, .12, 3.05, .12);
  }
  // Sleek overhanging pitched architectural dark-slate roof with sculpted snow drift cap
  const gable = new THREE.Shape();
  gable.moveTo(-3.55, 0); gable.lineTo(0, 2.35); gable.lineTo(3.55, 0); gable.lineTo(3.15, -.14); gable.lineTo(0, 1.98); gable.lineTo(-3.15, -.14); gable.closePath();
  villa.add(new THREE.ExtrudeGeometry(gable, { depth: 9.2, bevelEnabled: false }), slateRoof, new THREE.Matrix4().makeTranslation(0, 3.16, -4.6));
  const snowRidge = new THREE.Shape();
  snowRidge.moveTo(-3.25, .18); snowRidge.lineTo(0, 2.52); snowRidge.lineTo(3.25, .18); snowRidge.lineTo(2.95, .04); snowRidge.lineTo(0, 2.28); snowRidge.lineTo(-2.95, .04); snowRidge.closePath();
  villa.add(new THREE.ExtrudeGeometry(snowRidge, { depth: 8.8, bevelEnabled: false }), snowCap, new THREE.Matrix4().makeTranslation(0, 3.18, -4.4));
  // Architectural flue chimney
  villa.box(iron, 1.35, 5.1, .6, .48, 1.7, .48);
  // Panoramic floor-to-ceiling warm glowing architectural glass walls & gable apex window
  for (const z of [-2.1, .3, 2.2]) for (const s of [-1, 1]) villa.box(warmGlass, s * 2.72, 1.76, z, .05, 2.15, 1.45);
  villa.box(warmGlass, 0, 1.72, 3.42, 4.2, 2.25, .06);
  villa.box(iron, 0, 1.72, 3.46, .12, 2.30, .06);
  villa.box(warmGlass, 0, 1.72, -3.82, 3.4, 2.0, .06);
  // Gable attic triangular glass glow
  const triWin = new THREE.Shape(); triWin.moveTo(-1.45, 0); triWin.lineTo(0, 1.15); triWin.lineTo(1.45, 0); triWin.closePath();
  villa.add(new THREE.ExtrudeGeometry(triWin, { depth: .08, bevelEnabled: false }), warmGlass, new THREE.Matrix4().makeTranslation(0, 3.42, 3.38));

  const shape = villa.build(), homes = new THREE.InstancedBufferGeometry(); homes.setIndex(shape.index); for (const k of Object.keys(shape.attributes)) homes.setAttribute(k, shape.attributes[k]);
  // Retain the full model for every visible villa. Never submit the hundreds
  // of identical shells that are behind the camera.
  const every = mobile ? 4 : 2, size=Math.ceil(n/every);
  const sites = new Float32Array(size*4);
  for (let i=0;i<n;i+=every) {
    const x=lamps[i*3]+5,z=lamps[i*3+2];
    sites.set([x,land.heightAt(x,z),z,(i*.618%1)*6.283],i/every*4);
  }
  const selectHomes = visibleInstances(homes, [["spot",sites,4]], 12);
  keep(new THREE.Mesh(homes, builtMaterial({ attributes: "in vec4 spot;", place: "float c = cos(spot.w), s = sin(spot.w), k = .78 + .46 * fract(spot.w * 5.1); mat2 R = mat2(c, s, -s, c); p *= k; p.xz = R * p.xz; n.xz = R * n.xz; p += spot.xyz; if (fi.x > .55 && fi.x < .70) pa = mix(pa, fract(spot.w * 3.7) < .45 ? vec3(.07, .08, .10) : vec3(.22, .16, .11), step(.42, fract(spot.w * 9.3)));" })), "Sky Rail cabins");

  // Moored cutters provide familiar scale close to the water. Each boat
  // shares one lofted hull and a pair of cambered sails in a single draw.
  const moorings = [
    [60,-205,.86,.42], [-77,-131,1.1,1.22], [-51,-354,.91,.82],
    [-158,-509,1.04,-.23], [-330,-616,.8,.85], [-536,-717,1.18,2.18],
    [640,-531,.92,1.19], [373,-511,1.1,2.23], [425,-364,.79,.45],
    [171,-305,1.25,1.42], [320,-262,1.04,-.63], [165,-98,.89,.65], [317,-125,1.2,2.29],
  ];
  const craft = new Builder();
  const loft = (cols: number, rows: number, finish: Finish, sample: (u:number,v:number)=>number[]) => {
    const points: number[] = [], indices: number[] = [];
    for (let i=0; i<=rows; i++) for (let j=0; j<=cols; j++) {
      points.push(...sample(j/cols,i/rows));
      const v=i*(cols+1)+j;
      if (i && j) indices.push(v-cols-2,v-1,v, v-cols-2,v,v-cols-1);
    }
    const geo=new THREE.BufferGeometry();
    geo.setAttribute("position",new THREE.Float32BufferAttribute(points,3));
    geo.setIndex(indices); geo.computeVertexNormals();
    craft.add(geo,finish);
  };
  const enamel: Finish = { color: [.86,.88,.81], rough: .27, metal: .22 };
  const teak: Finish = { color: [.40,.18,.065], rough: .56, metal: .05 };
  const nickel: Finish = { color: [.55,.64,.72], rough: .24, metal: .87 };
  const navy: Finish = { color: [.018,.076,.135], rough: .19, metal: .34 };
  const halyard = (a: number[], b: number[], r: number, mat = nickel) => {
    const start = new THREE.Vector3().fromArray(a), end = new THREE.Vector3().fromArray(b);
    const axis = end.clone().sub(start);
    const spar = new THREE.CylinderGeometry(r, r, axis.length(), 5, 1, true);
    spar.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0), axis.normalize()));
    craft.add(spar.translate(...start.lerp(end, .5).toArray()), mat);
  };
  // Fine entry at the bow, a broad stern and curved sheer along the gunwales.
  const deck = (v: number) => 1.21 + .35 * (1-v)**3 + .14 * v**4;
  const halfBeam = (v: number) => 1.98 * Math.sin(v * 2.46)**.79;
  const station = (v: number) => 13*v - 6.5;
  const chine = (v: number, t: number) =>
    [halfBeam(v) * (1 - .84*t*t), deck(v) - t*2.4, station(v) + .78 * t * (1 - 2*v)];
  for (const side of [-1,1]) {
    const shell = (top: number, bottom: number, mat: Finish, rings: number) =>
      loft(mobile ? 14 : 22, rings, mat, (v, u) => {
        const [x,y,z] = chine(v, top + u * (bottom-top));
        return [side*x,y,z];
      });
    shell(0, .05, enamel, 1);
    shell(.05, .30, navy, 2);
    shell(.30, .34, teak, 1);
    shell(.34, 1, navy, 4);
    let last: number[] | undefined;
    for (let i=0; i<=8; i++) {
      const v=i/8, foot=[side*halfBeam(v),deck(v),station(v)], head=[foot[0], foot[1]+.57, foot[2]];
      halyard(foot, head, .025);
      if (last) halyard(last, head, .021);
      last=head;
    }
    halyard([side*1.87,1.24,.3],[0,13.5,-1],.029);
    for (let i=0; i<4; i++) craft.box(warmGlass,side*1.15,1.63,-.41+i*.9,.06,.31,.76);
  }
  loft(mobile ? 14 : 22,1,teak,(v,u)=>[(2*u-1)*halfBeam(v),deck(v),station(v)]);
  loft(1,8,navy,(u,t)=>{
    const [x,y,z]=chine(1,t);
    return [(2*u-1)*x,y,z];
  });
  craft.box(navy,0,1.45,1.1,2.31,.82,4.54);
  craft.box(enamel,0,1.92,1.1,2.54,.14,4.78);
  craft.box(navy,0,2.02,.96,1.35,.08,1.8);
  craft.box(warmGlass,0,1.61,3.38,1.94,.36,.06);
  craft.box(teak,0,1.52,5.66,2.13,.49,.54);
  halyard([0,1.22,-1],[0,16.5,-1],.082);
  halyard([0,2.29,-1],[0,2.68,5.65],.064);
  halyard([0,16.43,-1],[0,1.96,6.43],.024);
  halyard([0,14.02,-1],[0,1.57,-6.5],.026);
  halyard([-1.32,8.81,-1],[1.32,8.81,-1],.048);
  craft.box(deckGlow,0,16.56,-1,.14,.17,.14);
  for(const side of [-1,1]) {
    const sail: Finish = { color:side>0?[.96,.79,.55]:[.64,.88,1], rough:.91, metal:0 };
    loft(8,12,sail,(u,v)=>{
      const foot=side>0?6.6:4.94;
      return [(side>0 ? 1.48 : 1.05)*Math.sin(Math.PI*u)*(1-v),2.35+(side>0?13.7:11.5)*v+.4*u*(1-v),
        -1+side*(.09+foot*u*(1-v))];
    });
  }
  const model=craft.build(), fleet=new THREE.InstancedBufferGeometry();
  fleet.setIndex(model.index);
  for(const attr of Object.keys(model.attributes)) fleet.setAttribute(attr,model.attributes[attr]);
  fleet.setAttribute("anchor",new THREE.InstancedBufferAttribute(new Float32Array(moorings.flat()),4));
  fleet.instanceCount=moorings.length;
  const cloth=builtMaterial({
    attributes:"in vec4 anchor;",
    place:`
      float phase=clock*1.28+anchor.x*.12, roll=.054*sin(phase)+.038*sin(phase*.57);
      mat2 R=mat2(cos(roll),sin(roll),-sin(roll),cos(roll));
      if(fi.x>.88) {
        p.x*=1.+.10*sin(phase*1.31-p.y*.38);
        float reef=abs(fract((p.y+.14*p.z)*.63)-.5);
        pa*=.80+.20*smoothstep(0.,.10,reef);
        vec3 accent = mix(vec3(.024,.26,.49),vec3(.79,.15,.032),step(.58,fract(anchor.x*.231)));
        pa*=mix(vec3(1.),accent,smoothstep(10.,10.2,p.y)*(1.-smoothstep(12.,12.2,p.y)));
      }
      p.xy=R*p.xy; n.xy=R*n.xy;
      float yaw=anchor.w+.057*sin(phase*.24);
      mat2 Y=mat2(cos(yaw),sin(yaw),-sin(yaw),cos(yaw));
      p.xz=Y*p.xz; n.xz=Y*n.xz;
      p*=anchor.z; p.xz+=anchor.xy; p.y+=.17*sin(phase+.4);
    `,
    light:`if(fi.x>.88) c+=pa*(.21+.32*max(0.,dot(-n,moonDir))); `,
  });
  cloth.side=THREE.DoubleSide;
  const cutters = new THREE.Mesh(fleet,cloth);
  // Includes the outermost moorings and the full swept length of every mast.
  fleet.boundingSphere = new THREE.Sphere(new THREE.Vector3(40, 8, -400), 705);
  keep(cutters,"Sky Rail harbour cutters");
  cutters.frustumCulled = true;

  // ---- lamps, and a broken column of light under each on the sea ----
  const at: number[] = [], kind: number[] = [], seen = new THREE.Vector3(); for (let i = 0; i < n; i++) { seen.fromArray(lamps, i * 3); at.push(seen.x, seen.y + 4.6, seen.z); kind.push(i * .618 % 1); }
  const points = new THREE.BufferGeometry(); points.setAttribute("position", new THREE.Float32BufferAttribute(at, 3)); points.setAttribute("seed", new THREE.Float32BufferAttribute(kind, 1));
  const scale = { value: 900 };
  keep(new THREE.Points(points, new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, ...additive, uniforms: { ...airUniforms, scale },
    vertexShader: `${airGlsl} in float seed; uniform float scale; out vec3 tint; void main(){ vec4 v = viewMatrix * vec4(position, 1.); float d = -v.z, s = scale * 5.5 / d, px = max(s, 3.2); tint = mix(vec3(1., .56, .24), vec3(1., .78, .50), seed) * min(1., s * s / (px * px) * 5. + .16) * (.85 + .15 * sin(clock * 2. + seed * 40.)) * (1. - airDepth(d, eye.y, position.y)) * smoothstep(3., 30., d); gl_Position = projectionMatrix * v; gl_PointSize = min(px, 90.); }`,
    fragmentShader: "precision highp float; in vec3 tint; out vec4 o; void main(){ float r = length(gl_PointCoord - .5) * 2.; o = vec4(tint * (exp(-r * r * 26.) * 3.2 + .22 * exp(-r * 3.6)) * smoothstep(1., .7, r), 0.); }" })), "Sky Rail lamps", 6);
  const trail = new THREE.InstancedBufferGeometry(); trail.setAttribute("position", new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3)); trail.setIndex([0, 1, 2, 0, 2, 3]); trail.setAttribute("at", new THREE.InstancedBufferAttribute(new Float32Array(at), 3)); trail.instanceCount = n;
  keep(new THREE.Mesh(trail, new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, ...additive, side: THREE.DoubleSide, uniforms: airUniforms,
    vertexShader: `${airGlsl} in vec3 at; out vec2 q; out float k; void main(){ vec2 d = eye.xz - at.xz; float l = length(d); d /= l; float m = at.y / (at.y + max(eye.y, 1.)) * l, from = max(14., m * .45), to = min(l * .9, m * 2.2 + 60.); q = vec2(position.x, position.y); vec2 p = at.xz + d * mix(from, to, position.y) + vec2(-d.y, d.x) * position.x * (1.1 + l * .0042); k = smoothstep(2600., 700., l) * smoothstep(40., 120., l) * smoothstep(160., 60., eye.y); gl_Position = projectionMatrix * viewMatrix * vec4(p.x, .35, p.y, 1.); }`,
    fragmentShader: `precision highp float; ${airGlsl} in vec2 q; in float k; out vec4 o; void main(){ float b = texture(noiseMap, vec2(q.x * .05 + clock * .02, q.y * 1.9 - clock * .05)).b; o = vec4(vec3(1., .52, .20) * exp(-q.x * q.x * 4.) * smoothstep(0., .25, q.y) * smoothstep(1., .4, q.y) * smoothstep(.42, .72, b) * k * .75, 0.); }` })), "Sky Rail lamp trails", 5);

  // Tiered coastal light. Radius follows the actual cone at each mounting height.
  const lx = -206, lz = -325, ly = land.heightAt(lx, lz) - .6, k = 1.55;
  const b = new Builder();
  const copper: Finish = { color: [.22, .39, .37], rough: .43, metal: .67 };
  const ruby: Finish = { color: [.52, .035, .016], rough: .38, metal: .34 };
  const brass: Finish = { color: [.86, .48, .18], rough: .31, metal: .8 };
  const beacon: Finish = { color: [1, .74, .42], rough: .9, metal: 0, glow: 5.5 };
  const drum = (f: Finish, y: number, h: number, bottom: number, top = bottom) =>
    b.add(new THREE.CylinderGeometry(top, bottom, h, 40).translate(0, y, 0), f);
  const ring = (f: Finish, y: number, r: number, gauge: number) =>
    b.add(new THREE.TorusGeometry(r, gauge, 6, 40).rotateX(Math.PI / 2).translate(0, y, 0), f);
  const radius = (y: number) => 2.15 - .7 * y / 12;
  drum(stonePlinth, -1.15, 3.6, 2.85, 2.45);
  drum(masonry, 6, 12, radius(0), radius(12));
  drum(iron, .7, .18, 2.47, 2.28);
  for (const y of [3.55, 7.7, 10.8]) {
    const h = y > 10 ? .46 : .88;
    drum(ruby, y, h, radius(y - h/2) + .03, radius(y + h/2) + .03);
    for (const edge of [-1, 1]) ring(brass, y + edge * h/2, radius(y + edge * h/2) + .03, .036);
  }
  for (let i = 0; i < 12; i++) {
    const angle = i * Math.PI / 6;
    const mount = (f: Finish, y: number, r: number, w: number, h: number, d: number) =>
      b.box(f, r * Math.sin(angle), y, r * Math.cos(angle), w, h, d, angle);
    if (i % 3 !== 0) {
      const y = i % 3 === 1 ? 5.65 : 9.33;
      mount(iron, y, radius(y), .66, 1.33, .22);
      mount(warmGlass, y, radius(y)+.125, .46, 1.08, .04);
      mount(brass, y, radius(y)+.157, .5, .065, .03);
      mount(masonry, y-.67, radius(y)+.10, .86, .14, .38);
    }
    mount(iron, 12.81, 2.08, .064, 1.02, .064);
    mount(iron, 13.14, 1.10, .085, 1.6, .085);
    mount(copper, 11.76, 1.76, .11, .48, .43);
  }
  drum(iron, 11.83, .65, 1.51, 2.21);
  drum(copper, 12.19, .2, 2.24);
  ring(brass, 12.28, 2.2, .047);
  for (const y of [12.78, 13.29]) ring(iron, y, 2.08, .04);
  drum(beacon, 13.10, 1.62, .99);
  for (const y of [12.47, 13.11, 13.77]) ring(brass, y, 1.08, .044);
  drum(ruby, 14.02, .23, 1.39, 1.47);
  drum(copper, 14.59, .96, 1.54, .34);
  drum(iron, 15.23, .4, .34, .18);
  drum(brass, 15.87, 1.03, .076, .035);
  b.add(new THREE.SphereGeometry(.145, 12, 8).translate(0, 15.53, 0), brass);
  // Keeper's house with a pitched copper roof and lanterns facing the bay.
  b.box(stonePlinth, -5, -.85, -.8, 7, 2.55, 4.1);
  b.box(masonry, -5, 1.45, -.8, 6.7, 2.5, 3.7);
  b.box(iron, -7.1, 3.42, -1.42, .5, 1.86, .52);
  for (const side of [-1, 1]) {
    const slope = -side * .42;
    b.add(new THREE.BoxGeometry(7.28, .21, 2.48).rotateX(-slope).translate(-5, 3.1, -.8 + side * 1.08), copper);
    for (const x of [-7, -5, -3]) {
      b.box(iron, x, 1.56, -.8 + side * 1.85, 1.25, 1.36, .14);
      b.box(warmGlass, x, 1.56, -.8 + side * 1.93, 1, 1.09, .06);
      b.box(iron, x, 1.56, -.8 + side * 1.98, .08, 1.12, .04);
    }
  }
  const tower = new THREE.Mesh(b.build(), builtMaterial({ light: `
    vec3 local = (wp - vec3(${lx}., ${ly.toFixed(3)}, ${lz}.)) / ${k};
    if (fi.x > .70 && fi.z < .1) {
      float course = local.y * 3.3;
      vec2 brick = vec2(atan(local.x, local.z) * 2.54648 + .5 * mod(floor(course), 2.), course);
      vec2 edge = abs(fract(brick) - .5);
      float mortar = smoothstep(.43, .50, max(edge.x, edge.y)) * (1.-smoothstep(.18, .75, fwidth(course)));
      float grain = texture(noiseMap, local.xz * .31 + local.y * .15).g;
      c *= (.82 + .32 * grain - .32 * mortar) * (.64 + .36 * smoothstep(.4, 2.4, local.y));
      c *= 1. - .48 * smoothstep(10.8, 11.6, local.y);
    }
    c += pa * (1. - fi.z * .1) * vec3(1., .56, .24) * (.16 * exp(-max(0., local.y) * .18)
        + .62 * exp(-abs(local.y - 13.1) * 1.8));
  ` }));
  tower.position.set(lx, ly, lz);
  tower.scale.setScalar(k);
  keep(tower, "Sky Rail lighthouse");
  tower.frustumCulled = true;
  const lamp = new THREE.Vector3(lx, ly + 13.1 * k, lz), beam = new THREE.CylinderGeometry(.9, 24, 420, mobile ? 20 : 36, 1, true).translate(0, -210, 0).rotateZ(Math.PI / 2).rotateZ(-.028), twin = beam.clone().rotateY(Math.PI), both = new THREE.BufferGeometry();
  both.setAttribute("position", new THREE.Float32BufferAttribute([...beam.attributes.position.array, ...twin.attributes.position.array], 3)); both.setAttribute("normal", new THREE.Float32BufferAttribute([...beam.attributes.normal.array, ...twin.attributes.normal.array], 3)); both.setIndex([...beam.index!.array, ...Array.from(twin.index!.array, i => i + beam.attributes.position.count)]);
  const turn = { value: 0 };
  keep(new THREE.Mesh(both, new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, ...additive, side: THREE.DoubleSide, uniforms: { ...airUniforms, lamp: { value: lamp }, turn },
    vertexShader: "uniform vec3 lamp; uniform float turn; out vec3 wp, wn; void main(){ float c = cos(turn), s = sin(turn); mat2 R = mat2(c, s, -s, c); vec3 p = position, n = normal; p.xz = R * p.xz; n.xz = R * n.xz; wp = p + lamp; wn = n; gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.); }",
    fragmentShader: `precision highp float; ${airGlsl} uniform vec3 lamp; in vec3 wp, wn; out vec4 o; void main(){ vec3 r = wp - lamp; float t = clamp(length(r) / 420., 0., 1.), body = pow(abs(dot(normalize(wn), normalize(eye - wp))), 1.7), mist = .55 + .75 * texture(noiseMap, wp.xz * .006 + clock * .004).r; float face = abs(dot(normalize(r), normalize(eye - lamp))); o = vec4(vec3(1., .80, .52) * .38 * body * mist * pow(1. - t, 1.6) * smoothstep(0., .03, t) * (1. - .7 * smoothstep(.6, .98, face)), 0.); }` })), "Sky Rail beacon", 7);
  return { update(clock: number, height: number, fov: number, frustum: THREE.Frustum) { selectHomes(frustum); turn.value = clock * Math.PI * 2 / 18; scale.value = height / (2 * Math.tan(fov * Math.PI / 360)); }, dispose() { gone.forEach(f => f()); } };
}
