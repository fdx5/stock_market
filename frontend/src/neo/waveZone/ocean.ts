import * as THREE from 'three';
import { cdn } from '../../staticCdn';

const moonDirection = new THREE.Vector3(.18, .25, -1).normalize();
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
const nightPhoto = `
  vec2 skyUV(vec3 direction){
    return vec2(fract(.60+(atan(direction.x,-direction.z)-.18)*.15915494),
                .65+.355*asin(clamp(direction.y,0.,1.)));
  }
  float skyPhotoWeight(vec2 uv){
    // The rendered moon supplies the disc. Mask the source disc and its halo.
    return smoothstep(.024,.066,length((uv-vec2(.600,.668))*vec2(2.8,1.)));
  }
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
uniform sampler2D panorama;
uniform vec3 moon;
uniform float clock;
varying vec3 bearing;
${nightPhoto}
void main() {
  vec3 d = normalize(bearing);
  float altitude = max(0., d.y);
  float a = atan(d.x,-d.z);
  float longitude = fract(.60+(a-.18)*.15915494);
  vec3 col = mix(vec3(.021,.038,.067), vec3(.0014,.0032,.010), smoothstep(-.035,.63,altitude));
  vec2 skySample = skyUV(d);
  vec3 captured = texture2D(panorama,skySample).rgb;
  col = mix(col,captured*vec3(.25,.38,.56),.71*skyPhotoWeight(skySample));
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
  col = mix(col, vec3(.012,.026,.058) + vec3(.05,.084,.15)*exp(-8.*separation),bank*.33+cirrus*.08);
  // Staggered ridges have independent shapes and haze at each distance.
  float farCoast = smoothstep(.29,.56,abs(a+.08));
  float nearCoast = smoothstep(.49,.90,abs(a+.04));
  float coastRidge=texture2D(field,vec2(a*.28+.39,.17)).b;
  float detail=texture2D(field,vec2(a*.54+.65,.63)).b;
  float ridgeA=farCoast*(.028+.015*sin(a*10.+1.8)+.036*coastRidge*coastRidge+.010*detail
                      +.008*abs(sin(a*40.+coastRidge*4.5))+.0023*sin(a*98.));
  float ridgeB=nearCoast*(.010+.026*pow(detail,1.6)+.021*coastRidge+.007*sin(a*29.3)
                       +.005*abs(sin(a*68.+4.6*detail))+.002*sin(a*147.));
  float trees=texture2D(field,vec2(a*2.1+.14,.29)).b;
  float ridgeC=nearCoast*(.010+.017*trees+.007*sin(a*13.1));
  vec3 slopeTone=texture2D(panorama,vec2(fract(longitude*.88+.09),.574+clamp((d.y-ridgeB)*.7,-.09,.02))).rgb;
  float stone=dot(slopeTone,vec3(.2126,.7152,.0722));
  float air=exp(-7.*separation);
  col=mix(col,vec3(.009,.018,.036)+vec3(.016,.024,.045)*air,farCoast*(1.-smoothstep(ridgeA-.0011,ridgeA+.0011,d.y)));
  col=mix(col,vec3(.0045,.010,.021)+vec3(.011,.017,.030)*air+stone*vec3(.019,.026,.039),nearCoast*(1.-smoothstep(ridgeB-.0008,ridgeB+.0008,d.y)));
  col=mix(col,vec3(.0028,.007,.013)+stone*vec3(.016,.021,.025),nearCoast*.83*(1.-smoothstep(ridgeC-.0005,ridgeC+.0005,d.y)));

  float cluster=texture2D(field,vec2(a*.77,.37)).b;
  float shoreLine=.0024 + .003*detail + .0014*sin(a*13.);
  float lamps=0.;
  for(int i=0;i<2;i++) {
    float row=float(i);
    float cell = a*(122.+row*161.) + row*38.1;
    float seed=fract(sin(floor(cell)*95.27+row*38.9)*85721.3);
    float lampX=(fract(cell)-(.18+.65*seed))/(122.+row*161.);
    float lampY=d.y-shoreLine-seed*(.0027-row*.001);
    float lamp=exp(-length(vec2(lampX*1.04,lampY))*mix(1750.,2840.,seed));
    float glimmer=.82+.18*sin(clock*(1.+2.*seed)+seed*43.);
    lamps+=lamp*smoothstep(.35,.66,cluster)*smoothstep(.34,.7,seed)*glimmer;
  }
  float band=exp(-610.*abs(d.y-shoreLine));
  col+=vec3(.35,.125,.023)*band*max(0.,cluster-.34)*nearCoast*.39;
  col+=vec3(1.28,.71,.26)*lamps*max(farCoast*.72,nearCoast);
  gl_FragColor=vec4(col,1.);
  ${finishColor}
}`;

// The shoreline curves away to the east. The same profile drives the beach,
// wave shoaling and surface foam, so the shoreline stays fixed as the tide runs up.
const coastProfile = `
float shore(float x) {
  return -11.35 - .023*x + .68*sin(x*.172+.72) + .31*sin(x*.40-1.3);
}
float bed(float x, float z) {
  float distance = shore(x) - z;
  return min(-.23,-.92 - distance*.27 - .07*sin(x*.67+z*.25) - .045*sin(x*1.8-z*.9));
}
`;

const waveVertex = `
uniform float clock;
varying vec3 point;
varying vec2 slope;
varying vec3 crestDetail;
${coastProfile}
void swell(vec2 p, vec2 dir, float k, float a, float speed, float offset,
           inout vec3 displacement, inout vec2 grad){
  float phase=dot(p,dir)*k-clock*speed+offset;
  float s=sin(phase),c=cos(phase);
  displacement.y+=a*s;
  displacement.xz+=dir*(.32*a*c);
  grad+=a*k*c*dir;
}
void main(){
  vec2 p=position.xz;
  vec3 waves=vec3(0.);
  slope=vec2(0.);
  float distance=shore(p.x)-p.y;
  float offshore=smoothstep(10.,46.,distance);
  float setEnergy=.68+.26*sin(.13*p.x+.05*p.y-clock*.12)+.11*sin(p.x*.31-p.y*.21+clock*.16);
  float farFalloff=1.-smoothstep(44.,225.,length(p));
  swell(p,vec2(.28,.96),.42,.18*setEnergy,.92,.6*sin(.10*p.x),waves,slope);
  swell(p,vec2(-.40,.92),.62,.095,1.06,1.8,waves,slope);
  swell(p,vec2(.49,.87),.95,.052,1.54,.38*sin(p.y*.24),waves,slope);
  swell(p,vec2(-.76,.65),1.7,.026,2.06,4.2,waves,slope);
  swell(p,vec2(.71,.70),2.53,.024,2.83,.7*sin(p.x*.39+p.y*.43),waves,slope);
  swell(p,vec2(-.26,.97),3.93,.012,3.95,.7,waves,slope);

  // A rising underwater shelf slows the wave packets and steepens their leading face.
  // Weight changes along the crest make the wave peel in sections across the bay.
  float approach = smoothstep(-.62,1.45,distance)*(1.-smoothstep(7.,17.,distance));
  float phase = distance*.59 + .67*sin(p.x*.21) + .32*sin(p.x*.47 + clock*.12) + clock*.81 + .22*sin(clock*.34);
  float packet = .59 + .30*sin(clock*.32-p.x*.145) + .17*sin(clock*.46+p.x*.41);
  float warp = phase + .47*sin(phase);
  float base = .5 + .5*cos(warp);
  float bump = pow(base, 5.);
  float height = approach * (.92 + .19*sin(p.x*.27) + .081*sin(p.x*.93+phase*.57)) * packet;
  float curl = smoothstep(.73,1.,base) * height * .59;
  waves.y += height * (bump-.12);
  waves.z += curl - .1*sin(phase)*approach;
  slope.y += 5. * pow(base,4.) * .295 * sin(warp)*(1.+.47*cos(phase))*height;
  slope.x -= 5. * pow(base,4.) * .5 * sin(warp)*height*(.092*cos(p.x*.20)+.10*cos(p.x*.42+clock*.12));
  // Oblique waves from two directions break into staggered sections as they
  // encounter the shallows. Their periods and wavelengths are independent.
  float crossPhase=distance*.83-p.x*.26+clock*1.34+.57*sin(p.x*.41+clock*.21);
  float obliquePhase=distance*.76+p.x*.37+clock*.59+.6*sin(p.x*.26-clock*.17)+1.8;
  vec2 crossCrests=.5+.5*cos(vec2(crossPhase,obliquePhase));
  vec2 crossCurls=crossCrests*crossCrests*crossCrests;
  vec2 crossEnergy=approach*vec2(.15+.21*sin(p.x*.13-clock*.22)*sin(p.x*.13-clock*.22),
                               .12+.24*cos(p.x*.31+clock*.17)*cos(p.x*.31+clock*.17));
  waves.y+=dot(crossCurls-.15,crossEnergy);
  waves.z+=dot(crossCurls,crossEnergy)*.43;
  vec2 crossSlope=1.5*sin(vec2(crossPhase,obliquePhase))*crossCrests*crossCrests*crossEnergy;
  slope+=vec2(dot(crossSlope,vec2(.26,-.37)),dot(crossSlope,vec2(.83,.76)));
  float surge = .26*sin(phase-.8)*(1.-smoothstep(-.6,2.7,distance));
  waves.y += surge - offshore*.03;
  point=vec3(p.x,-.98,p.y)+waves*farFalloff;
  crestDetail=vec3(bump,approach*packet,phase);
  gl_Position=projectionMatrix*viewMatrix*vec4(point,1.);
}`;

const seaFragment = `
uniform sampler2D field;
uniform sampler2D waterNormal;
uniform sampler2D shoreFoam;
uniform sampler2D panorama;
uniform float clock;
uniform vec3 moon;
varying vec3 point;
varying vec2 slope;
varying vec3 crestDetail;
${coastProfile}
${nightPhoto}

void main() {
  vec2 p=point.xz;
  vec3 V=normalize(cameraPosition-point);
  float range=distance(cameraPosition,point);
  float depth=max(0.,point.y-bed(p.x,p.y));
  float shoreRange=shore(p.x)-p.y;
  float nearDetail = 1.-smoothstep(38.,125.,range);
  vec4 currents=texture2D(field,p*vec2(.049,.069)+clock*vec2(.002,-.010));
  vec4 ripples=texture2D(field,p.yx*vec2(.29,.18)+clock*vec2(-.024,.015)+currents.rg*.13);
  vec4 flecks=texture2D(field,p*vec2(.91,1.29)+currents.rg*.42-clock*vec2(.014,.058));
  vec2 eddy=(currents.rg-.5)*.18;
  vec2 normalA=texture2D(waterNormal,p*vec2(.11,.22)+eddy-vec2(.006,.027)*clock).xy-.5;
  vec2 normalB=texture2D(waterNormal,p.yx*vec2(.22,.39)-eddy.yx+vec2(.024,-.014)*clock).yx-.5;
  vec2 fine=((currents.rg-.5)*.28 + (ripples.gr-.5)*.20 + (flecks.rg-.5)*.11 + normalA*.20 + normalB*.11)*nearDetail;
  vec3 N=normalize(vec3(-slope.x+fine.x,1.,-slope.y+fine.y));
  float ndv=clamp(dot(N,V),0.,1.);
  float fresnel=.029+.971*pow(1.-ndv,5.);
  vec3 refl=reflect(-V,N);
  float elevation=clamp(refl.y,0.,1.);
  vec3 sky=mix(vec3(.033,.051,.086), vec3(.003,.010,.027),smoothstep(0.,.64,elevation));
  vec2 skySample=skyUV(refl);
  sky=mix(sky,texture2D(panorama,skySample).rgb*vec3(.24,.38,.56),.53*skyPhotoWeight(skySample));
  sky+=vec3(.053,.100,.170)*exp(-7.*length(refl-moon));
  vec3 deep=vec3(.0017,.0105,.0175)+vec3(.003,.008,.013)*currents.b;
  vec3 thin=vec3(.014,.037,.043)*(.60+.54*currents.b);
  vec3 subsurface=mix(thin,deep,1.-exp(-depth*.8));
  float transmitted=smoothstep(.20,.93,crestDetail.x)*crestDetail.y;
  subsurface+=vec3(.013,.108,.124)*transmitted*(.32+.52*max(dot(-moon+vec3(0.,.37,0.),N),0.));
  vec3 col=mix(subsurface,sky,fresnel*.91+.045);

  // The specular lobe follows the moon and refracts through the surface slopes.
  vec3 H=normalize(moon+V);
  float nh=max(0.,dot(N,H));
  float glitter=pow(nh,420.)*1.68 + pow(nh,63.)*.10;
  float reflectionPath=exp(-10.5*abs(normalize(vec2(-V.x,-V.z)).x-moon.x));
  float stretch=pow(max(dot(vec2(refl.x,refl.z),vec2(moon.x,moon.z)),0.),16.);
  col += vec3(.64,.77,1.)*(glitter*(.26+fresnel*.75) + stretch*reflectionPath*.053*fresnel*currents.b);

  // Lace follows the rolling crest and thins into irregular patches in its wake.
  // A different flow field advects the wash toward the beach and then back to sea.
  float cycle = atan(sin(crestDetail.z),cos(crestDetail.z));
  float steepWater = smoothstep(.11,.59,length(slope))*smoothstep(.16,.47,crestDetail.y);
  float breaking = clamp(.91*smoothstep(.66,.98,crestDetail.x)*smoothstep(.20,.66,crestDetail.y)
                         + steepWater*smoothstep(.20,.70,currents.b)*.28,0.,1.);
  float wake = smoothstep(.06,.64,cycle)*(1.-smoothstep(1.25,2.76,cycle)) * crestDetail.y;
  float wetEdge=1.-smoothstep(.024,.36,depth);
  float wall=clamp(abs(slope.y)*1.08,0.,.72);
  vec2 flow=vec2(p.x,p.y+point.y*wall*1.8)+vec2(.69*currents.g,1.27*currents.r+sin(crestDetail.z)*.30);
  vec4 lace=texture2D(field,flow*vec2(.27,.48)-vec2(0.,clock*.055));
  vec4 bubbles=texture2D(field,flow.yx*vec2(.66,.95)+lace.rg*.38+vec2(clock*.07,0.));
  vec4 grains=texture2D(field,flow*vec2(2.15,2.9)+bubbles.rg*.66-vec2(clock*.11,clock*.16));
  vec2 photographed=texture2D(shoreFoam,flow*vec2(.19,.33)+bubbles.rg*.18+vec2(clock*.012,-clock*.059)).rg;
  float froth=texture2D(shoreFoam,flow.yx*vec2(.37,.30)-.22*lace.rg+vec2(-clock*.049,clock*.03)).g;
  float foamPatch=smoothstep(.24,.67,currents.b*.56+lace.b*.59);
  float bubbly=smoothstep(.20,.67,photographed.x*.62+photographed.y*.27+grains.b*.28);
  float air=smoothstep(.19,.65,photographed.y*.49+froth*.26+bubbles.b*.36);
  float wash=smoothstep(.29,.63,photographed.x*.54+froth*.31+lace.b*.26);
  float whiteWater=clamp(breaking*(.26+.53*air+.22*bubbly) +
    wake*foamPatch*(.74*bubbly+.42*air) + wetEdge*wash*.74,0.,1.);
  whiteWater *= nearDetail * (1.-smoothstep(9.,21.,shoreRange));
  vec3 foam=mix(vec3(.105,.17,.204),vec3(.74,.80,.84),
    smoothstep(.06,.91,.30*bubbly+.38*breaking+.27*air+.13*grains.b));
  foam*=.81+.19*clamp(N.y,0.,1.);
  col=mix(col,foam,whiteWater*.89);
  float fog=smoothstep(100.,310.,range);
  col=mix(col,vec3(.022,.039,.058),fog*.8);
  gl_FragColor=vec4(col,1.);
  ${finishColor}
}`;

function waterGrid(segments: number) {
  // Concentrate vertices over the shallow shelf. The same mesh extends to the horizon.
  const geometry = new THREE.PlaneGeometry(2, 2, segments, segments);
  geometry.rotateX(-Math.PI / 2);
  const points = geometry.attributes.position;
  const remap = (v: number) => Math.sign(v) * (17 * Math.abs(v) + 320 * Math.pow(Math.abs(v), 5.7));
  for (let i = 0; i < points.count; i++)
    points.setXYZ(i, remap(points.getX(i)), -1.47, remap(points.getZ(i))-12);
  geometry.computeBoundingSphere();
  return geometry;
}

function coast(field: THREE.DataTexture, sandColor: THREE.Texture, sandNormal: THREE.Texture) {
  const geometry = new THREE.PlaneGeometry(126, 44, 170, 80);
  geometry.rotateX(-Math.PI/2);
  const sand = new THREE.ShaderMaterial({
    uniforms:{field:{value:field},moon:{value:moonDirection},sandColor:{value:sandColor},sandNormal:{value:sandNormal}},
    vertexShader:`
      varying vec3 point;
      ${coastProfile}
      void main(){
        point=vec3(position.x,bed(position.x,position.z-3.0),position.z-3.0);
        gl_Position=projectionMatrix*viewMatrix*vec4(point,1.);
      }`,
    fragmentShader:`
      uniform sampler2D field;
      uniform sampler2D sandColor;
      uniform sampler2D sandNormal;
      uniform vec3 moon;
      varying vec3 point;
      ${coastProfile}
      void main() {
        float distanceToWater = point.z - shore(point.x);
        vec4 grit=texture2D(field,point.xz*.52);
        vec4 pebbles=texture2D(field,point.xz*4.4+grit.rg*.24);
        vec2 uv=point.xz*.62+(grit.rg-.5)*.155;
        vec3 sand=texture2D(sandColor,uv).rgb*.73+texture2D(sandColor,uv*.42+vec2(.32,.51)).rgb*.27;
        vec2 grains=texture2D(sandNormal,uv).rg-.5;
        float wet=1.-smoothstep(.12,2.35,distanceToWater+grit.b*.37+pebbles.r*.1);
        vec3 N=normalize(vec3((grit.r-.5)*.19+grains.x*.84,1.,-.27+grains.y*.84));
        float sheen=pow(max(dot(normalize(moon+normalize(cameraPosition-point)),N),0.),24.);
        vec3 col=sand*mix(vec3(.27,.32,.40),vec3(.062,.096,.134),wet)*(.83+.31*grit.b);
        col+=vec3(.09,.16,.22)*sheen*wet*.24;
        gl_FragColor=vec4(col,1.);
        ${finishColor}
      }`,
  });
  return new THREE.Mesh(geometry,sand);
}

/** The breaking face curls ahead of the heightfield before collapsing into wash. */
function rollingSurf(clock: {value:number}, field: THREE.DataTexture, foam: THREE.Texture) {
  const geometry = new THREE.PlaneGeometry(37,1,160,15);
  const material = new THREE.ShaderMaterial({
    uniforms:{clock,field:{value:field},foam:{value:foam}},
    vertexShader:`
      uniform float clock;
      varying vec3 point;
      varying vec2 stripe;
      varying float activeWave;
      ${coastProfile}
      void main(){
        float x=position.x;
        float phase=.67*sin(x*.21)+.32*sin(x*.47+clock*.12)+clock*.81+.22*sin(clock*.34);
        float distance=mod(-phase,6.2831853)/.59;
        float packet=.59+.30*sin(clock*.32-x*.145)+.17*sin(clock*.46+x*.41);
        float height=(.92+.19*sin(x*.27))*packet*smoothstep(-.62,1.45,distance);
        float breakZone=smoothstep(.50,1.44,distance)*(1.-smoothstep(2.21,4.31,distance));
        activeWave=breakZone*smoothstep(.36,.77,packet);
        float t=uv.y;
        float turnover=sin(t*3.1415926);
        float deformation=.049*sin(x*1.85+clock*3.8)+.033*sin(x*4.4-clock*5.1);
        point=vec3(x,
          -.98+height*(.70+(turnover*.34-t*t*.46)*breakZone)+deformation*turnover,
          shore(x)-distance+height*(.34+breakZone*(turnover*.36+t*.58)));
        stripe=vec2(x,t);
        gl_Position=projectionMatrix*viewMatrix*vec4(point,1.);
      }`,
    fragmentShader:`
      uniform float clock;
      uniform sampler2D field;
      uniform sampler2D foam;
      varying vec3 point;
      varying vec2 stripe;
      varying float activeWave;
      void main(){
        if(activeWave<.02) discard;
        vec4 breakup=texture2D(field,vec2(stripe.x*.22,stripe.y*.73+clock*.04));
        vec2 captured=texture2D(foam,vec2(stripe.x*.28+.17*breakup.r,stripe.y*.88+.062*clock)).rg;
        float threads=smoothstep(.18,.82,breakup.b*.61+captured.x*.72+captured.y*.29);
        float splash=smoothstep(.0,.26,stripe.y)*(1.-smoothstep(.71,1.,stripe.y));
        float opacity=activeWave*splash*(.08+.66*threads)*smoothstep(.04,.23,breakup.b);
        vec3 color=mix(vec3(.032,.14,.18),vec3(.65,.76,.82),threads);
        gl_FragColor=vec4(color,opacity);
        ${finishColor}
      }`,
    transparent:true, depthWrite:false, side:THREE.DoubleSide, forceSinglePass:true,
  });
  const sheet=new THREE.Mesh(geometry,material);
  sheet.frustumCulled=false;
  sheet.renderOrder=-6;
  return sheet;
}

// Short-lived mist lifts off the front of a breaking crest. Instances vary
// horizontally along the shore and age independently rather than bursting in sync.
function coastalMist(random: () => number, clock: {value:number}, field: THREE.DataTexture, count: number) {
  const origin = Float32Array.from({length:count*3}, random);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(origin,3));
  const material = new THREE.ShaderMaterial({
    uniforms:{clock,field:{value:field}},
    vertexShader:`
      uniform float clock;
      varying float alpha,seed;
      ${coastProfile}
      void main() {
        float x = position.x*37.-18.5;
        float initial = 1.65 + position.z*1.86;
        float delay = initial*.59+.67*sin(x*.21)+.32*sin(x*.47+clock*.12)+.22*sin(clock*.34);
        float cycle=mod(clock*.81 + delay,6.2831853)/.81;
        float t=cycle-position.y*.36;
        float impact=.59+.30*sin(clock*.32-x*.145)+.17*sin(clock*.46+x*.41);
        vec3 p=vec3(x+(position.z-.4)*t*1.8,-.46+t*(1.08+position.y*2.3)-3.4*t*t,shore(x)-initial+t*(.62+position.z*1.8));
        vec4 v=viewMatrix*vec4(p,1.);
        gl_Position=projectionMatrix*v;
        alpha=smoothstep(0.,.12,t)*(1.-smoothstep(.36,.91,t))*smoothstep(.42,.81,impact);
        gl_PointSize=clamp((14.+67.*position.z)/max(2.,-v.z),1.,15.);
        seed=position.z;
        if(t<=0. || t>.92) gl_Position=vec4(2.,2.,2.,1.);
      }`,
    fragmentShader:`
      uniform sampler2D field;
      varying float alpha,seed;
      void main(){
        float falloff = 1.-smoothstep(.04,.5,length(gl_PointCoord-.5));
        float cloud=texture2D(field,gl_PointCoord*.7+seed).b;
        gl_FragColor=vec4(.61,.73,.84,alpha*falloff*falloff*cloud*.67);
        ${finishColor}
      }`,
    transparent:true, depthWrite:false,
  });
  const mist=new THREE.Points(geometry,material);
  mist.frustumCulled=false;
  mist.renderOrder=-5;
  return mist;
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
  const loader = new THREE.TextureLoader();
  const lunarDisc = loader.load(cdn('/3d/moon.webp'));
  lunarDisc.colorSpace = THREE.SRGBColorSpace;
  // Greg Zaal / Poly Haven, Rogland Moonlit Night (CC0).
  const panorama = loader.load('/3d/wave-zone/night-panorama.webp');
  panorama.colorSpace = THREE.SRGBColorSpace;
  panorama.wrapS = THREE.RepeatWrapping;
  // Three.js ocean example normal map and Poly Haven's photo-scanned Coast Sand 01.
  const waterNormal = loader.load('/3d/wave-zone/water-detail.webp');
  // Foam crop from Wyncliffe's Crashing waves at North Bondi photograph (CC0).
  const shoreFoam = loader.load('/3d/wave-zone/shore-foam.webp');
  const sandColor = loader.load('/3d/walk/out/coast_sand_01_diff.webp');
  sandColor.colorSpace = THREE.SRGBColorSpace;
  const sandNormal = loader.load('/3d/walk/out/coast_sand_01_nor.webp');
  for (const map of [waterNormal, shoreFoam, sandColor, sandNormal]) {
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = 8;
  }
  const clock = { value: 0 };
  const shared = { clock, field: { value: field }, moon: { value: moonDirection }, panorama: { value: panorama } };
  const skyMaterial = new THREE.ShaderMaterial({
    uniforms: { ...shared, lunarDisc: { value: lunarDisc } },
    vertexShader: skyVertex, fragmentShader: skyFragment, side: THREE.BackSide, depthWrite: false,
  });
  skyMaterial.addEventListener('dispose', () => {
    for (const map of [field,lunarDisc,panorama,waterNormal,shoreFoam,sandColor,sandNormal]) map.dispose();
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), skyMaterial);
  dome.frustumCulled = false;
  dome.renderOrder = 10;
  scene.add(dome, stars(random));

  const sea = new THREE.Mesh(waterGrid(mobile ? 166 : 226), new THREE.ShaderMaterial({
    uniforms: { ...shared, waterNormal: { value: waterNormal }, shoreFoam: { value: shoreFoam } },
    vertexShader: waveVertex, fragmentShader: seaFragment,
  }));
  scene.add(sea, coast(field,sandColor,sandNormal), rollingSurf(clock,field,shoreFoam), coastalMist(random,clock,field,mobile ? 580 : 1080));
  return seconds => { clock.value = seconds; };
}
