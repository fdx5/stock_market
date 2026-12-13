import * as T from "three";
import { leg, rail, wrap, type Species, type Marine, type Shoal, type Visitor } from "./route";
import { marineMotion, marinePigment } from "./marineShaders";
import { animal } from "./animalGeometry";
import type { Uniforms } from "./land";

const { sin, cos, PI } = Math;
const shared = /* glsl */ `
uniform float t;
varying vec3 p,n,eye;
varying vec4 motif;
varying float seed,dist;
`;
const vs =
  shared +
  /* glsl */ `
attribute float phase;
attribute vec4 pattern;
void main(){
 p=position;
 motif=pattern;
 vec3 v=p, N=normal;
 seed=phase;
 float span=abs(p.z);
 ${marineMotion}
 #ifdef MANTA
  float w=2.16*t+seed-1.01*span+.51*p.x;
  float wing=max(0.,span-.38);
  float tail=max(0.,p.x-.75);
  float beat=sin(w), bend=cos(w);
  v.y+=.53*wing*beat-.14*tail*sin(t+seed+p.x);
  N.z-=N.y*sign(p.z)*.53*(step(.38,span)*beat-1.01*wing*bend);
  N.x-=N.y*.27*wing*bend;
 #endif
 #ifdef TERN
  float flap=5.51*t+seed-.53*span;
  float lift=.55+.45*sin(1.27*t+seed);
  float angle=.16+.88*lift*sin(flap);
  float arm=max(0.,span-.18);
  v.y+=arm*sin(angle);
  v.z+=sign(p.z)*arm*(cos(angle)-1.);
  N.z-=sign(p.z)*N.y*step(.18,span)*(sin(angle)-arm*.47*lift*cos(flap)*cos(angle));
 #endif
 #ifdef DRAGON
  // Hinge the teeth, tongue and beard with the jaw. Keep the skull
  // rigid while the neck transmits the swimming wave into the spine.
  float id=pattern.x, u=pattern.y;
  if(id==5.||id==7.||id==11.||id==14.){
    float gape=.028+.17*pow(.5+.5*cos(1.87*t+seed),4.);
    mat2 hinge=mat2(cos(gape),sin(gape),-sin(gape),cos(gape));
    vec2 pivot=vec2(-3.89,-.23);
    v.xy=hinge*(v.xy-pivot)+pivot;
    N.xy=hinge*N.xy;
  }
  float wave=seed-2.*t, lift=seed-1.61*t;
  float flex=smoothstep(-3.68,-1.37,p.x);
  if(id==12.||id==13.||id==14.)flex=0.;
  float a=.98*p.x+wave,b=.81*p.x+lift;
  v.z+=.77*mix(sin(wave-3.1),sin(a),flex);
  v.y+=.38*mix(cos(lift-2.6),cos(b),flex);
  N.x-=flex*(.75*cos(a)*N.z-.31*sin(b)*N.y);
  if(id>=13.){
    float sway=2.58*t+seed-7.9*u+.83*span;
    float amplitude=u*u*(id==13.?.48:.18);
    v.y+=amplitude*sin(sway);
    v.z+=amplitude*sign(p.z)*cos(.84*sway);
  }
 #endif
 #ifdef KOI
  float a=4.86*t+seed-2.84*p.x;
  float tail=max(0.,p.x+.38);
  v.z+=.29*tail*sin(a);
  N.x-=N.z*.29*(step(-.38,p.x)*sin(a)-2.84*tail*cos(a));
 #endif
 #ifdef JELLY
  float a=2.36*t+seed;
  float skirt=max(-p.y,0.);
  v.xz*=1.+.16*sin(a+p.y);
  v.y+=.17*sin(a-1.1)*smoothstep(-.3,1.,p.y);
  v.x+=skirt*.24*sin(a+2.8*p.y);
  v.z+=skirt*.14*cos(1.24*a+2.6*p.y);
 #endif
 vec4 world=instanceMatrix*vec4(v,1.);
 eye=cameraPosition-world.xyz;
 n=normalize(mat3(instanceMatrix)*N);
 vec4 mv=viewMatrix*world;
 dist=-mv.z;
 gl_Position=projectionMatrix*mv;
}`;
const fs =
  shared +
  /* glsl */ `
uniform vec3 mist,sun,skinTone;
uniform sampler2D stone;
float line(float x,float w){
 return 1.-smoothstep(w,w+max(.001,fwidth(x)),abs(x));
}
void main(){
 vec3 V=normalize(eye), N=normalize(n);
 if(dot(N,V)<0.) N=-N;
 vec3 L=normalize(vec3(-.55,.83,.42));
 float light=.54+.46*dot(N,L);
 float edge=pow(max(0.,1.-dot(N,V)),2.4);
 float glint=pow(max(0.,dot(reflect(-V,N),L)),29.);
 // Interpolation can shift a constant material ID by a few ulps.
 float style=floor(motif.x+.5),u=motif.y;
 vec3 gold=vec3(1.,.69,.24), pearl=vec3(.92,.965,1.);
 vec3 ink=vec3(.012,.029,.085);
 vec3 c=skinTone, glow=vec3(0.);
 float alpha=1.;
 vec2 skin=vec2(p.x,abs(p.z)+p.y*.54);
 float grain=texture2D(stone,skin*.81+seed).r;
 if(style>.5)c=pearl;
 if(style>1.5)c=gold;
 if(style>2.5)c=ink;
 #ifdef MANTA
  if(style<.5||style>3.5){
   float span=abs(p.z);
   float border=style>3.5?abs(motif.z):0.;
   float wave=p.x-.42*span+.13*sin(4.*span+seed);
   float stripe=.5+.5*cos(wave*14.+2.*grain);
   c=mix(vec3(.021,.079,.24),skinTone,.11+.39*stripe+.25*grain);
   c=mix(c,pearl,.75*smoothstep(.03,.18,-p.y));
   vec2 cell=vec2(wave*6.,span*8.);
   cell.x+=.5*floor(cell.y);
   float dots=line(length(fract(cell)-.5),.095)*(1.-smoothstep(.45,1.,fwidth(cell.x)));
   glow=vec3(.44,.99,1.)*(dots*.74+.24*pow(stripe,8.));
   glow+=gold*line(border-.917,.019);
   c=mix(c,vec3(.56,.99,1.),smoothstep(.95,1.,border));
  }
 #endif
 #if defined(KOI) || defined(DRAGON)
  if(style<.5){
   float angle=atan(motif.w,motif.z);
   vec2 tiles=vec2(p.x*8.,angle*3.1831);
   tiles.x+=floor(tiles.y)*.5;
   vec2 q=fract(tiles)-.5;
   float scale=line(q.x+q.y*q.y-.22,.036)*(1.-smoothstep(.38,1.,fwidth(tiles.x)));
   #ifdef KOI
    float pigment=sin(8.*p.x+1.9*sin(angle)+seed)+1.6*(grain-.5);
    c=mix(pearl,skinTone,smoothstep(-.51,-.26,pigment));
    c=mix(c,ink,smoothstep(.86,1.14,pigment)*step(.5,fract(seed)));
    c=mix(c,gold,.54*step(.76,fract(seed*3.)));
   #else
    c=mix(vec3(.012,.148,.21),skinTone,.19+.45*grain+.14*sin(p.x*5.));
    c=mix(c,gold,.74*smoothstep(.36,.84,-motif.w));
   #endif
   glow=gold*.49*scale+.18*skinTone*smoothstep(.32,.49,q.x);
  }else if(style>3.5 && style<4.5){
   float ribs=.5+.5*cos(31.*motif.z+5.*u);
   c=mix(skinTone,pearl,.12+.61*u);
   glow=gold*(.32*ribs+.45*smoothstep(.86,.99,abs(motif.z)));
  }
 #endif
 #ifdef DRAGON
  float hide=texture2D(stone,vec2(p.x+.42*p.z,p.y+.35*abs(p.z))*3.4).r;
  float ridges=.5+.5*cos(46.*u+3.*grain);
  if(style<.5||style==5.){
    float face=1.-smoothstep(-3.6,-2.,p.x);
    float mask=smoothstep(.02,.5,abs(p.z));
    c=mix(c,vec3(.012,.079,.085)+vec3(.032,.342,.278)*(.5*grain+hide)*(.52+.48*mask),face*.86);
    glow*=1.-.71*face;
    if(style==5.) c=mix(vec3(.055,.11,.104),vec3(.77,.53,.263),smoothstep(.33,.58,-p.y));
  }
  if(style==6.||style==7.) c=style==6.?vec3(.119,.008,.018):vec3(.52,.076,.103);
  if(style==8.){
    vec2 iris=vec2(p.x+4.25,p.y-.198-.51*(p.x+4.25))*vec2(5.24,11.24);
    float spokes=.5+.5*cos(31.*atan(iris.y,iris.x)+4.*hide);
    float ember=1.-smoothstep(.48,1.,length(iris));
    c=vec3(.85,.083,.006)*(.27+.65*ember);
    glow=vec3(1.,.48,.035)*(.26+ember*(.69+.56*spokes+.09*sin(2.*t)));
  }
  if(style==9.) {
    c=mix(vec3(.019,.103,.107),vec3(.45,.46,.219),.51*hide+.39*u);
    glow=gold*.21*pow(abs(motif.w),9.)*hide;
  }
  if(style==10.||style==11.) c=mix(vec3(.73,.45,.22),pearl,smoothstep(0.,.71,u));
  if(style==12.){
    c=mix(vec3(.16,.073,.049),gold,smoothstep(.02,.83,u))*(.66+.38*ridges);
    glow=.15*u*gold;
  }
  if(style==13.||style==14.){
    c=mix(vec3(.96,.58,.17),pearl,.32+.63*u);
    float strand=.5+.5*cos(24.*motif.z+3.*sin(9.*u));
    c*=.48+.33*strand+.17*u;
    glow=(style==13.?.32:.088)*gold;
  }
  if(style==15.) c=mix(vec3(.012,.07,.091),skinTone,.09+.59*u)*(.67+.38*grain+.22*sin(18.*motif.w));
  if(style==0.||style==5.||style==9.){
    c*=.64+.74*hide;
    vec3 socket=vec3(p.x+4.25,p.y-.198,abs(p.z)-.535);
    glow+=vec3(.93,.168,.023)*exp(-16.*length(socket));
  }
  if(style==3.){ c=vec3(.008,.003,.009); edge*=.08; glint*=.14; }
  else edge*=.58;
 #endif
 #ifdef TERN
  if(style<.5)c=mix(pearl,ink,smoothstep(.155,.19,p.y+.08*(p.x+.92)));
  if(style>3.5)c=mix(vec3(.46,.59,.74),pearl,.28+.72*abs(motif.z));
 #endif
 #ifdef JELLY
  if(style<.5){
   float a=atan(p.z,p.x);
   float veins=pow(.5+.5*cos(a*12.+.55*sin(u*11.)),12.);
   float fringe=line(u-.96,.019)+.55*line(u-.84,.006);
   float pulse=pow(.5+.5*cos(12.*u-3.*t-seed),6.);
   c=mix(skinTone,vec3(.21,.89,1.),u);
   glow=c*(.21+.39*pulse)+vec3(1.,.72,.86)*(.48*veins+.77*fringe);
   alpha=.39+.45*edge+.16*veins;
  }else{
   c=style>3.5?mix(skinTone,pearl,grain):mix(skinTone,gold,.54);
   glow=c*(.34+.31*cos(14.*p.y+3.*t+seed));
  }
 #endif
 ${marinePigment}
 vec3 color=c*(.41+.61*light)+glow+glint*(.58+.36*sun);
 color+=edge*(.27*sun+.27*skinTone+.11);
 float fade=smoothstep(1.8,5.,dist)*(1.-smoothstep(32.,48.,dist));
 if(fade<.01)discard;
 gl_FragColor=vec4(mix(color,mist,.8*smoothstep(15.,49.,dist)),alpha*fade);
}`;
// Size, maximum group size and base colour. Instance capacity includes
// adjacent encounters while the camera changes direction.
const fauna: Record<Species, [number, number, number]> = {
  manta: [1.14, 4, 0x2cddff],
  koi: [0.55, 14, 0xff5713],
  tern: [0.74, 12, 0xffedde],
  jelly: [1.04, 8, 0xec76ff],
  dragon: [1.22, 1, 0x31f5a9],
  turtle: [0.92, 2, 0x58d9a2],
  dolphin: [0.91, 3, 0x77cffb],
  octopus: [0.84, 2, 0xff7462],
  puffer: [0.57, 4, 0xffcd43],
  clown: [0.421, 8, 0xff7541],
  tang: [0.437, 7, 0x328bff],
  idol: [0.39, 6, 0xffcd25],
  anthias: [0.351, 12, 0xff4c88],
};
const species = Object.keys(fauna) as Species[];
const visitors: Visitor[] = ["turtle", "dolphin", "puffer", "octopus"];
const shoals: Shoal[] = ["clown", "tang", "idol", "anthias"];

export class Migration extends T.Group {
  private flocks: T.InstancedMesh[] = [];
  private m = new T.Object3D();
  constructor(uniforms: Uniforms) {
    super();
    species.forEach((type) => {
      const [, limit, tint] = fauna[type];
      const fish = type === "puffer" || shoals.some((name) => name === type);
      const material = new T.ShaderMaterial({
        vertexShader: vs,
        fragmentShader: fs,
        defines: { [type.toUpperCase()]: 1, ...(fish ? { SHOAL: 1 } : {}) },
        side: T.DoubleSide,
        forceSinglePass: true,
        transparent: true,
        uniforms: { ...uniforms, skinTone: { value: new T.Color(tint).convertLinearToSRGB() } },
      });
      const mesh = new T.InstancedMesh(animal(type), material, limit * 5);
      mesh.geometry.setAttribute(
        "phase",
        new T.InstancedBufferAttribute(new Float32Array(mesh.count), 1).setUsage(T.DynamicDrawUsage),
      );
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.renderOrder = -1;
      this.flocks.push(mesh);
      this.add(mesh);
    });
  }
  private frustum = new T.Frustum();
  private projection = new T.Matrix4();
  private bounds = new T.Sphere();
  private pose = new Float32Array(5);
  private orbit = new T.Euler();

  private submit(mesh: T.InstancedMesh, phase: number, radius: number) {
    this.bounds.center.copy(this.m.position);
    this.bounds.radius = radius;
    if (!this.frustum.intersectsSphere(this.bounds)) return;
    this.m.updateMatrix();
    mesh.geometry.attributes.phase.setX(mesh.count, phase % (2 * PI));
    mesh.setMatrixAt(mesh.count++, this.m.matrix);
  }

  // Orient each pass once from the route at the encounter, never from
  // the live camera. Manual orbit, pauses and backwards seeks stay stable.
  private swim(type: Marine, cue: number, age: number, time: number, school: boolean) {
    if (age <= -6 || age >= 8) return;
    const m = this.m,
      mesh = this.flocks[species.indexOf(type)];
    const [size, limit] = fauna[type];
    const scale = Math.sqrt(this.pose[2]);
    const dir = (cue % 3 === 1 ? -1 : 1) * (!school && cue % 4 === 3 ? -1 : 1);
    const speed = (school ? 1.88 : type === "dolphin" ? 2.23 : 1.31) + 0.17 * sin(5 * cue);
    const along = dir * (-age * speed + (school ? -2.66 : -1.39) + 1.74 * sin(cue * 4.23));
    const bank = (school ? 1 : -1) * (cue % 5 >= 3 ? -1 : 1);
    const dolphin = type === "dolphin",
      turtle = type === "turtle",
      octopus = type === "octopus";
    const spacing = dolphin ? 3.1 : turtle ? 2.85 : octopus ? 2.42 : school ? 1.14 : 1.73;
    const fade = T.MathUtils.smoothstep(age, -6, -4.25) * (1 - T.MathUtils.smoothstep(age, 6, 8));
    for (let j = 0; j < limit; j++) {
      const a = cue * 3.751 + j * 2.4 + (school ? 1.6 : 0);
      const row = school ? Math.floor(j / 2) : j;
      const wing = j % 2 ? -1 : 1;
      const wave = 1.24 * time + a;
      const x = along + dir * (row * spacing + (school ? 0.37 * wing : 0) + 0.23 * sin(a + time));
      const y =
        bank * (school ? 2.74 : cue === 0 ? 2.47 : 2.78) +
        0.35 * sin(0.74 * x + time * 0.88) +
        0.19 * cos(wave) +
        (school ? wing * (0.49 + 0.185 * sin(a)) : -bank * j * 0.13) +
        (dolphin ? 0.56 * sin(wave) : octopus ? 0.42 * cos(wave) : 0);
      const z =
        (school ? -1.76 + 0.88 * sin(a) - 0.24 * row : -1.47 - 1.15 * j) + 1.06 * sin(age * 0.57 + cue + row * 0.37);
      const body = size * scale * fade * (1 + 0.158 * sin(a)) * (turtle && j === 1 ? 0.63 : 1);
      m.position.set(x * scale, y * scale, z).applyEuler(this.orbit);
      m.position.x -= this.pose[3];
      const turn = 0.31 * cos(age * 0.57 + cue + row * 0.37) + 0.145 * sin(wave);
      m.rotation.set(
        (turtle ? 0.53 * dir : 0.06) + 0.18 * sin(wave),
        (dir < 0 ? PI : 0) + turn,
        dolphin ? -0.34 * cos(wave) : 0.136 * sin(wave),
        "YXZ",
      );
      m.quaternion.premultiply(this.heading);
      m.scale.setScalar(body);
      // Mix two species on every third pass.
      const other = school && cue % 3 === 0 && j % 3 === 1;
      const batch = other ? this.flocks[species.indexOf(type === "tang" ? "anthias" : "tang")] : mesh;
      this.submit(batch, a, body * 2.84);
    }
  }
  private heading = new T.Quaternion();
  update(time: number, camera: T.Camera) {
    for (const mesh of this.flocks) mesh.count = 0;
    this.frustum.setFromProjectionMatrix(
      this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    // Encounters overlap. Some overtake the whale, others meet it head-on
    // or cross its bow. Positions depend on the playhead so seeks are stable.
    const cell = Math.floor(time / 10),
      m = this.m;
    for (let i = cell - 2; i <= cell + 2; i++) {
      const cue = wrap(i, 120),
        at = cue * 10,
        age = time - i * 10 - 3;
      const type = leg(at).fauna[Math.floor((at % 100) / 20)];
      const passAge = age + 3;
      if (Math.abs(passAge) < 9) {
        rail(at, this.pose);
        this.orbit.set((-this.pose[1] * PI) / 180, (this.pose[0] * PI) / 180, 0, "YXZ");
        this.heading.setFromEuler(this.orbit);
        const chapter = Math.floor(cue / 10);
        const group = shoals[(cue + chapter) % shoals.length];
        // Leave clear water around the dragon's head on its close pass.
        if (type !== "dragon") this.swim(group, cue, passAge, time, true);
        // Use the return pass of each pair for larger marine animals.
        // The harbour also opens with a turtle and its smaller companion.
        if ((cue % 2 === 1 && type !== "dragon") || cue === 0) {
          const visitor = cue === 0 ? "turtle" : visitors[(Math.floor(cue / 2) + chapter + 1) % visitors.length];
          this.swim(visitor, cue, passAge, time, false);
        }
      }
      if (cue % 2 === 1 && type !== "dragon") continue;
      const k = species.indexOf(type),
        mesh = this.flocks[k],
        side = type === "dragon" ? (cue % 2 ? 1 : -1) : cue % 4 ? 1 : -1;
      const jelly = type === "jelly",
        pass = cue % 3 === 1;
      const drift = jelly ? 5.2 : pass ? 6.3 : 2.4;
      const x = (age - (cue === 0 ? 4 : 0)) * drift - 2.7;
      if (Math.abs(x) > 47 || Math.abs(age) >= 17) continue;
      for (let j = 0; j < fauna[type][1]; j++) {
        const a = cue * 5.3 + j * 17.37,
          rank = Math.ceil(j / 2),
          wing = j % 2 ? 1 : -1;
        const size = fauna[type][0] * (1 + 0.24 * sin(a));
        const ray = type === "manta",
          dragon = type === "dragon";
        const dz = ray ? 2.92 * wing * rank : dragon ? 0 : type === "tern" ? wing * rank * 0.96 : sin(a * 3.1) * 2.35;
        const y =
          (jelly ? 0.62 * age : 0) +
          side * (type === "tern" ? 3.65 : ray ? 2.85 : 2.3) +
          (ray ? wing * 0.65 : sin(a * 0.4) * 1.15) +
          0.53 * sin(time * 1.16 + a);
        const z = (ray ? -6.15 : -4.35) + dz + age * sin(cue * 2.3) * 1.36 + 1.55 * cos(a + time * 0.42);
        const stagger = ray ? j * 3.25 - 4.4 : dragon ? -2 : type === "tern" ? rank * 0.95 : 4 * cos(a);
        // Ease past the camera on the first, head-on temple pass.
        const lead = type === "dragon" && at % 100 === 0 && !pass ? 2.5 * (1 - T.MathUtils.smoothstep(age, 0, 2)) : 0;
        m.position.set(x + stagger + lead, y, z);
        // Cull before submitting high-detail meshes. The phase stays with
        // each individual even when its index in the batch changes.
        m.rotation.set(
          (dragon ? 0.092 : 0.3) * sin(0.97 * time + a),
          (pass ? PI : 0) + 0.25 * sin(a + time * 0.54) + 0.18 * sin(cue),
          0.14 * cos(a + time),
          "XYZ",
        );
        m.scale.setScalar(size * (1 - T.MathUtils.smoothstep(Math.abs(age), 14, 17)));
        this.submit(mesh, a, size * (dragon ? 6.6 : 3.4));
      }
    }
    for (const mesh of this.flocks) {
      mesh.visible = mesh.count > 0;
      if (mesh.visible) {
        mesh.instanceMatrix.needsUpdate = true;
        mesh.geometry.attributes.phase.needsUpdate = true;
      }
    }
  }
}
