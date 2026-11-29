import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { cdn } from '../../staticCdn';

const moonDirection = new THREE.Vector3(0.26, 0.28, -1).normalize();
const shore = [
  [-6.3, -10.8, 2.15], [5.9, -15.7, 1.85], [-14.4, -1.5, 2.3],
] as const;

function randomSequence() {
  let seed = 8191;
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

/** One tile supplies filtered ripple slopes, cloud density and broken cellular foam. */
function oceanField(random: () => number) {
  const size = 256;
  const pixels = new Uint8Array(size * size * 4);
  const noise = Float32Array.from({ length: 128 * 128 }, random);
  function sample(x: number, y: number, period: number) {
    x *= period;
    y *= period;
    const i = Math.floor(x), j = Math.floor(y), m = period - 1;
    const a = x - i, b = y - j;
    const u = a * a * (3 - 2 * a), v = b * b * (3 - 2 * b);
    const n00 = noise[(j & m) * 128 + (i & m)], n10 = noise[(j & m) * 128 + ((i + 1) & m)];
    const n01 = noise[((j + 1) & m) * 128 + (i & m)], n11 = noise[((j + 1) & m) * 128 + ((i + 1) & m)];
    return (n00 + (n10 - n00) * u) * (1 - v) + (n01 + (n11 - n01) * u) * v;
  }
  const heights = new Float32Array(size * size);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = i / size, y = j / size, index = j * size + i;
      let h = 0;
      for (let k = 0; k < 6; k++) h += sample(x, y, 4 << k) * Math.pow(0.54, k);
      heights[index] = h;
      pixels[index * 4 + 2] = Math.min(255, h * 124);
      const px = x * 12 + h * 1.3, py = y * 12 + sample(y, x, 32) * 0.32;
      const ix = Math.floor(px), iy = Math.floor(py);
      let first = 20, second = 20;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const id = (((iy + dy + 12) % 12) * 12 + (ix + dx + 12) % 12) * 2;
        const sx = ix + dx + noise[id] - px, sy = iy + dy + noise[id + 1] - py;
        const distance = sx * sx + sy * sy;
        if (distance < first) { second = first; first = distance; }
        else if (distance < second) second = distance;
      }
      pixels[index * 4 + 3] = Math.round(255 * Math.exp(-10 * (Math.sqrt(second) - Math.sqrt(first))));
    }
  }
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const dx = heights[j * size + ((i + 1) & 255)] - heights[j * size + ((i + 255) & 255)];
    const dy = heights[((j + 1) & 255) * size + i] - heights[((j + 255) & 255) * size + i];
    const index = (j * size + i) * 4;
    pixels[index] = THREE.MathUtils.clamp(128 + dx * 940, 0, 255);
    pixels[index + 1] = THREE.MathUtils.clamp(128 + dy * 940, 0, 255);
  }
  const texture = new THREE.DataTexture(pixels, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

const finishColor = `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;

const skyVertex = `
varying vec3 bearing;
void main() {
  bearing = position;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
  gl_Position.z = gl_Position.w * .99999;
}`;
const skyFragment = `
uniform sampler2D field;
uniform sampler2D lunarDisc;
uniform vec3 moon;
uniform float clock;
varying vec3 bearing;
void main() {
  vec3 d = normalize(bearing);
  float altitude = max(0., d.y);
  vec3 col = mix(vec3(.021,.038,.067), vec3(.0014,.0032,.010), smoothstep(-.035,.63,altitude));
  float separation = length(d - moon);
  col += vec3(.085,.132,.214) * exp(-12.*separation) + vec3(.25,.33,.42)*exp(-57.*separation);
  if (separation < .023) {
    vec3 east = normalize(cross(moon,vec3(0.,1.,0.)));
    vec3 north = cross(east,moon);
    vec2 uv = vec2(dot(d,east),dot(d,north))/.046+.5;
    vec4 disc = texture2D(lunarDisc,uv);
    float rim = 1.-smoothstep(.0202,.0218,separation);
    col = mix(col, vec3(.96,1.12,1.32)*(.6+disc.r*1.45),rim);
  }
  // A high cirrus layer and a lower bank drift at different angular speeds.
  vec2 cloudUV = d.xz / (altitude+.095)*.15;
  vec2 drift = vec2(clock*.00055,clock*.00012);
  float cloud = texture2D(field,cloudUV*vec2(.75,1.6)+drift).b*.8
              + texture2D(field,cloudUV*2.4-drift).b*.2;
  float bank = smoothstep(.42,.67,cloud) * (1.-smoothstep(.12,.5,altitude));
  float cirrus = smoothstep(.56,.73,texture2D(field,cloudUV*vec2(.7,3.8)-drift).b);
  col = mix(col, vec3(.012,.026,.058) + vec3(.09,.13,.21)*exp(-8.*separation),bank*.57+cirrus*.12);
  // Discontinuous headlands, with a few distant coastal lights, frame the open water.
  float a = atan(d.x,-d.z);
  float coast = smoothstep(.24,1.34,abs(a-.09));
  float ridge = texture2D(field,vec2(a*.23+.42,.17)).b;
  float h = coast * (.013+.052*ridge*ridge + .016*sin(a*11.+3.) + .008*sin(a*34.+ridge*7.));
  col = mix(col,vec3(.004,.009,.018),coast*(1.-smoothstep(h-.0015,h+.0015,d.y)));
  float cell = a*270.;
  float seed = fract(sin(floor(cell)*93.07)*2394.7);
  float lightBand = exp(-2300.*abs(d.y-(.0035 + .003*ridge + seed*.002)));
  float lights = exp(-86.*abs(fract(cell)-seed)) * smoothstep(.53,.72,seed);
  col += vec3(.93,.53,.23)*lightBand*lights*coast;
  gl_FragColor=vec4(col,1.);
  ${finishColor}
}`;

const waveVertex = `
uniform float clock;
varying vec3 point;
varying vec2 slope;
varying float compression;
void swell(vec2 p, vec2 dir, float k, float a, float speed, float offset,
           inout vec3 displacement, inout vec2 grad, inout float fold){
  float phase=dot(p,dir)*k-clock*speed+offset;
  float s=sin(phase),c=cos(phase);
  displacement.y+=a*s;
  displacement.xz+=dir*(.65*a*c);
  grad+=a*k*c*dir;
  fold+=a*k*s;
}
void main(){
  vec2 p=position.xz;
  vec3 wave=vec3(0.);
  slope=vec2(0.); compression=0.;
  float sets = .79 + .25*sin(p.x*.18 + p.y*.087-clock*.19) + .12*sin(p.x*.31-p.y*.14+clock*.22);
  swell(p,vec2(.21,.978),.51,.51*sets,1.34,.36*sin(.15*p.x),wave,slope,compression);
  swell(p,vec2(-.51,.86),.83,.23,1.93,1.8,wave,slope,compression);
  swell(p,vec2(.69,.724),1.26,.14,2.61,.32*sin(p.y*.31),wave,slope,compression);
  swell(p,vec2(-.18,.984),2.18,.065,3.7,4.2,wave,slope,compression);
  swell(p,vec2(.55,.835),3.15,.032,3.24,.8*sin(p.x*.44+p.y*.21),wave,slope,compression);
  float resolved=1.-smoothstep(26.,120.,length(p));
  point=vec3(p.x,-1.24,p.y)+wave*resolved;
  gl_Position=projectionMatrix*viewMatrix*vec4(point,1.);
}`;

const seaFragment = `
uniform sampler2D field;
uniform float clock;
uniform vec3 moon;
uniform vec3 reefs[3];
varying vec3 point;
varying vec2 slope;
varying float compression;
void main() {
  vec2 p=point.xz;
  vec3 V=normalize(cameraPosition-point);
  float distanceToEye=distance(cameraPosition,point);
  vec4 n1=texture2D(field,p*vec2(.053,.104)+clock*vec2(-.0019,-.014));
  vec4 n2=texture2D(field,p.yx*vec2(.23,.16)+clock*vec2(-.027,.011));
  vec2 ripples=(n1.rg-.5)*.31+(n2.gr-.5)*.17;
  vec3 N=normalize(vec3(-slope.x+ripples.x,1.,-slope.y+ripples.y));
  float facing=clamp(dot(V,N),0.,1.);
  float fresnel=.025+.975*pow(1.-facing,5.);
  vec3 reflectDir=reflect(-V,N);
  vec3 sky=mix(vec3(.036,.067,.106),vec3(.004,.010,.025),smoothstep(0.,.65,reflectDir.y));
  vec3 water=mix(vec3(.003,.021,.029),vec3(.011,.055,.067),smoothstep(-.05,.42,compression));
  vec3 col=mix(water,sky,fresnel*.9+.1);
  vec3 H=normalize(moon+V);
  float nh=max(dot(N,H),0.);
  float spec=pow(nh,350.)*1.4+pow(nh,38.)*.098;
  col+=vec3(.65,.80,.99)*spec*(.27+fresnel*.85);
  float nearReef=100.;
  for(int i=0;i<3;i++) nearReef=min(nearReef,length((p-reefs[i].xy)*vec2(.87,1.13))-reefs[i].z);
  float splash=max(0.,1.-abs(nearReef)*.23);
  float crest=smoothstep(.43,.72,compression+n1.b*.17);
  float swellSet = smoothstep(.20,.58,n1.b*.67+n2.b*.46);
  float runup = .38 + .62*smoothstep(-.22,.55,compression+n1.b*.4);
  float foamAmount=clamp(crest*swellSet + .89*splash*splash*runup,0.,1.);
  vec4 spindrift=texture2D(field,p*vec2(.65,.93)+.11*n1.rg-clock*vec2(.01,.038));
  float lace=smoothstep(.28,.87,n1.a*.34+n2.a*.79+spindrift.a*.35+n2.b*.28);
  float foam=foamAmount*(lace*.8+spindrift.b*.25)*(.72+.49*spindrift.b);
  col=mix(col,vec3(.32,.47,.57)*(.67+.33*n2.b),foam);
  float distant=smoothstep(62.,240.,distanceToEye);
  col=mix(col,vec3(.019,.037,.063),distant*.88);
  gl_FragColor=vec4(col,1.);
  ${finishColor}
}`;

function waterGrid(segments: number) {
  // Increasing spacing away from the lounge resolves individual nearby swells.
  const geometry = new THREE.PlaneGeometry(2, 2, segments, segments);
  geometry.rotateX(-Math.PI / 2);
  const points = geometry.attributes.position;
  const remap = (v: number) => Math.sign(v) * (22 * Math.abs(v) + 290 * Math.pow(Math.abs(v), 4.8));
  for (let i = 0; i < points.count; i++)
    points.setXYZ(i, remap(points.getX(i)), -1.24, remap(points.getZ(i)));
  geometry.computeBoundingSphere();
  return geometry;
}

function basaltReef(random: () => number) {
  const chunks: THREE.BufferGeometry[] = [];
  for (const [cx, cz, radius] of shore) {
    for (let j = 0; j < 12; j++) {
      const rock = new THREE.IcosahedronGeometry(1, j === 0 ? 6 : 3);
      const pos = rock.attributes.position;
      const scale = j === 0 ? radius : radius * (.15 + random() * .49);
      const angle = random() * Math.PI * 2;
      const offset = j === 0 ? 0 : radius * (.48 + random() * .98);
      const ox = cx + Math.cos(angle) * offset * 1.3;
      const oz = cz + Math.sin(angle) * offset;
      const tilt = random() * .35;
      const height = scale * (.47 + random() * .52);
      const colors = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        const ridges = Math.sin(x * 8 + y * 7 + cx) * Math.sin(z * 5 + y * 4);
        const fracture = .09 * ridges + .07 * Math.sin(x * 5 - y * 3 + z * 4 + angle);
        const k = 1 + fracture + .055 * Math.cos(11 * z + 3 * x + angle);
        const wx = ox + scale * x * k * 1.22;
        const wy = -1.39 + (y * k - tilt * x) * height;
        const wz = oz + scale * z * k * .86;
        pos.setXYZ(i, wx, wy, wz);
        const strata = .5 + .5 * Math.sin(wy * 15 + wx * 1.8 + wz * 2.4 + ridges * 2);
        const value = .08 + .052 * strata + .04 * y + .025 * ridges;
        colors.set([value * .77, value * .87, value], i * 3);
      }
      rock.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      // Blend radial and facet normals, keeping fracture edges without a triangular sheen.
      rock.computeVertexNormals();
      const normal = rock.attributes.normal;
      const n = new THREE.Vector3();
      const radial = new THREE.Vector3();
      for (let i = 0; i < normal.count; i++) {
        n.fromBufferAttribute(normal, i);
        radial.set((pos.getX(i)-ox)/1.45, (pos.getY(i)+1.39)*1.28, (pos.getZ(i)-oz)/.73).normalize();
        n.lerp(radial,.67).normalize();
        normal.setXYZ(i,n.x,n.y,n.z);
      }
      chunks.push(rock);
    }
  }
  const combined = mergeGeometries(chunks)!;
  chunks.forEach(chunk => chunk.dispose());
  return combined;
}

const rockVertex = `
attribute vec3 color;
varying vec3 tint,point,norm;
void main() {
  point=position; tint=color; norm=normal;
  gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
}`;

const rockFragment = `
uniform vec3 moon;
uniform sampler2D field;
varying vec3 tint,point,norm;
void main(){
  vec2 uv=point.xz*.57+vec2(point.y*.36,point.y*.71);
  vec4 grain=texture2D(field,uv);
  vec4 pores=texture2D(field,uv*4.8);
  float layer=sin(point.y*26.+point.x*4.2+point.z*3.7+grain.b*4.);
  vec3 N=normalize(norm+vec3(grain.r-.5,layer*.10,grain.g-.5)*.38 + vec3(pores.r-.5,0.,pores.g-.5)*.12);
  float diffuse=max(dot(N,moon),0.);
  float wet=1.-smoothstep(-.86,.25,point.y);
  vec3 H=normalize(normalize(cameraPosition-point)+moon);
  vec3 color=tint*(.12+.45*diffuse+.26*grain.b)*(.69+.22*pores.b+.14*layer)*vec3(.65,.78,1.);
  color*=mix(1.,.54,wet);
  color+=vec3(.24,.34,.45)*pow(max(dot(H,N),0.),mix(20.,80.,wet))*(.09+.62*wet);
  gl_FragColor=vec4(color,1.);
  ${finishColor}
}`;

function seaSpray(random: () => number, count: number) {
  const origins = new Float32Array(count * 3);
  const trajectory = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const [x, z, size] = shore[i % shore.length];
    const angle = random() * Math.PI * 2;
    const width = (.35 + random() * .53) * size;
    origins.set([x + Math.cos(angle) * width, -.96 + random() * .35, z + Math.sin(angle) * width - .5], i * 3);
    trajectory.set([Math.cos(angle) * (1.1 + random() * 1.8), 2.3 + random() * 4.9,
      Math.sin(angle) * (1 + random() * 2.1), random()], i * 4);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(origins, 3));
  geometry.setAttribute('jet', new THREE.BufferAttribute(trajectory, 4));
  return geometry;
}

const sprayVertex = `
attribute vec4 jet;
uniform float clock;
varying float alpha,seed;
void main(){
  // Use the dominant swell's phase at the obstacle to time each impact.
  float phase=(dot(position.xz,vec2(.21,.978))*.51+.36*sin(.15*position.x)-1.57)/1.34;
  float age=mod(clock-phase-.36*jet.w,4.689);
  vec3 p=position+jet.xyz*age;
  p.y-=4.9*age*age;
  vec4 eye=viewMatrix*vec4(p,1.);
  gl_Position=projectionMatrix*eye;
  seed=jet.w;
  alpha=smoothstep(.0,.09,age)*(1.-smoothstep(.7,1.5,age))*(.4+.6*jet.w);
  if(p.y < -1.5 || age>1.55) { gl_Position=vec4(2.,2.,2.,1.); alpha=0.; }
  gl_PointSize=clamp((16.+82.*jet.w*jet.w)/max(1.,-eye.z),1.,16.);
}`;
const sprayFragment = `
uniform sampler2D field;
varying float alpha,seed;
void main(){
  vec2 p=gl_PointCoord-.5;
  float radius=length(p*vec2(1.,.8));
  float shape=1.-smoothstep(.02,.5,radius);
  float density=texture2D(field,gl_PointCoord*.31+seed*3.).b;
  gl_FragColor=vec4(.47,.61,.72,alpha*shape*shape*density*.68);
  ${finishColor}
}`;

/** A thin fan of water opens against each rock, then separates into spray. */
function breakerSheets(shared: { clock: { value: number }, field: { value: THREE.DataTexture } }) {
  const sheets = shore.map(([x, z, radius]) => {
    const sheet = new THREE.PlaneGeometry(2, 1, 30, 12);
    const reef = new Float32Array(sheet.attributes.position.count * 3);
    for (let i = 0; i < reef.length; i += 3) reef.set([x, z, radius], i);
    sheet.setAttribute('reef', new THREE.BufferAttribute(reef, 3));
    return sheet;
  });
  const geometry = mergeGeometries(sheets)!;
  sheets.forEach(sheet => sheet.dispose());
  const material = new THREE.ShaderMaterial({
    uniforms: shared, side: THREE.DoubleSide, forceSinglePass: true, transparent: true, depthWrite: false,
    vertexShader: `
      attribute vec3 reef;
      uniform float clock;
      varying vec2 coord;
      varying float life;
      void main() {
        coord=uv;
        float phase=(dot(reef.xy,vec2(.21,.978))*.51+.36*sin(.15*reef.x)-1.57)/1.34;
        float age=mod(clock-phase,4.689);
        life=age/1.5;
        float flight=life*2.-1.;
        float arc=max(0.,1.-flight*flight);
        float spread=position.x;
        float fingers=.83+.09*sin(spread*13.+reef.x)+.08*sin(spread*28.+life);
        vec3 p=vec3(reef.x,-1.07,reef.y-.6);
        p.x+=spread*reef.z*(.47+.46*life+.25*uv.y);
        p.y+=uv.y*(.16+arc*reef.z*1.48*fingers)*(1.-.65*spread*spread);
        p.z+=.32*uv.y+arc*uv.y*uv.y*(1.13+.26*sin(spread*14.+life))+spread*spread*.5;
        gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
        if(life>=1.) gl_Position=vec4(2.,2.,2.,1.);
      }`,
    fragmentShader: `
      uniform sampler2D field;
      varying vec2 coord;
      varying float life;
      void main() {
        vec4 grain=texture2D(field,coord*vec2(.85,.48)-vec2(0.,life*.5));
        vec4 lace=texture2D(field,coord*vec2(2.2,.8)+grain.rg*.13-vec2(0.,life*.7));
        float edges=(1.-smoothstep(.67,1.,abs(coord.x*2.-1.)))*smoothstep(0.,.19,coord.y);
        float density=smoothstep(.17,.68,grain.b+.23*lace.a-life*.26);
        float breakup=smoothstep(.0,.17,life)*(1.-smoothstep(.49,1.,life));
        float alpha=edges*density*breakup*(.47+.27*grain.a)*(1.-smoothstep(.78,1.,coord.y));
        gl_FragColor=vec4(mix(vec3(.16,.31,.37),vec3(.65,.8,.91),grain.a*.4+coord.y*.6),alpha);
        ${finishColor}
      }`,
  });
  const sheet = new THREE.Mesh(geometry, material);
  sheet.frustumCulled = false;
  sheet.renderOrder = -6;
  return sheet;
}
function stars(random: () => number) {
  const count = 2000, vectors = new Float32Array(count * 3), flux = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const angle = random() * Math.PI * 2, h = random(), r = Math.sqrt(1 - h * h);
    vectors.set([r * Math.cos(angle), h, r * Math.sin(angle)], i * 3);
    flux[i] = .16 + .84 * Math.pow(random(), 4.5);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(vectors, 3));
  geometry.setAttribute('flux', new THREE.BufferAttribute(flux, 1));
  const material = new THREE.ShaderMaterial({
    uniforms: { moon: { value: moonDirection } },
    vertexShader: `
      attribute float flux;
      uniform vec3 moon;
      varying float brightness;
      void main(){
        gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);
        gl_Position.z=gl_Position.w*.99998;
        gl_PointSize=1.+1.8*flux;
        brightness=flux*smoothstep(.012,.22,position.y)*smoothstep(.05,.27,length(position-moon));
      }`,
    fragmentShader: `
      varying float brightness;
      void main(){
        float star=1.-smoothstep(.05,.5,length(gl_PointCoord-.5));
        gl_FragColor=vec4(.63,.79,1.,brightness*star*.88);
        ${finishColor}
      }`,
    transparent: true, depthWrite: false,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = -10;
  return points;
}

export function buildOcean(scene: THREE.Scene, mobile: boolean): (timeSeconds: number) => void {
  const random = randomSequence();
  const field = oceanField(random);
  const lunarDisc = new THREE.TextureLoader().load(cdn('/3d/moon.webp'));
  lunarDisc.colorSpace = THREE.SRGBColorSpace;
  const clock = { value: 0 };
  const shared = { clock, field: { value: field }, moon: { value: moonDirection } };
  const skyMaterial = new THREE.ShaderMaterial({
    uniforms: { ...shared, lunarDisc: { value: lunarDisc } },
    vertexShader: skyVertex, fragmentShader: skyFragment, side: THREE.BackSide, depthWrite: false,
  });
  skyMaterial.addEventListener('dispose', () => { field.dispose(); lunarDisc.dispose(); });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), skyMaterial);
  dome.frustumCulled = false;
  dome.renderOrder = 10;
  scene.add(dome, stars(random));

  const sea = new THREE.Mesh(waterGrid(mobile ? 132 : 196), new THREE.ShaderMaterial({
    uniforms: { ...shared, reefs: { value: shore.map(([x, z, radius]) => new THREE.Vector3(x, z, radius)) } },
    vertexShader: waveVertex, fragmentShader: seaFragment,
  }));
  const rocks = new THREE.Mesh(basaltReef(random), new THREE.ShaderMaterial({
    uniforms: shared, vertexShader: rockVertex, fragmentShader: rockFragment,
  }));
  const spray = new THREE.Points(seaSpray(random, mobile ? 590 : 1150), new THREE.ShaderMaterial({
    uniforms: shared, vertexShader: sprayVertex, fragmentShader: sprayFragment,
    transparent: true, depthWrite: false,
  }));
  spray.frustumCulled = false;
  spray.renderOrder = -5;
  scene.add(sea, rocks, breakerSheets(shared), spray);
  return seconds => { clock.value = seconds; };
}
