import * as T from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import orreryUrl from "./orrery.glb?url";

const RALLY_SCALE = 2;

type Uniforms = Record<string, { value: unknown }>;

const eclipseLight = /* glsl */ `
// A tilted flow of starlight wraps around an eclipse. Work in projected
// coordinates so the bend and the fine lanes remain continuous across the axis.
vec3 eclipseLight(vec2 p, float t, vec3 tint, float grain){
 float r=length(p);
 float px=max(.0015,fwidth(r));
 vec2 n=p/max(.0001,r);
 float angle=.17+.052*sin(t*.32);
 vec2 q=mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*p;
 float x=q.x;
 float bend=sqrt(max(.0,1.-x*x));
 float slope=1.+.22*abs(x);
 float height=q.y+.075;
 float lane=min(abs(height-1.09*bend),abs(height+.89*bend));
 float track=mix(abs(height),lane,1.-smoothstep(.85,1.21,abs(x)));
 float falloff=smoothstep(.84,1.03,r)*(1.-smoothstep(1.08,3.12,abs(x)));
 float turbulence=n3(vec3(x*3.-t,track*15.,t*.21));
 float veils=sin(73.*track/slope+5.*grain+2.6*turbulence+x*1.9);
 float flow=exp(-track*8./slope)*(.45+1.1*turbulence+.21*veils);
 float filament=exp(-track/max(.009,px))+.27*exp(-abs(track-.044)*84.);
 float beams=(.37+.63*grain)*(.71-.26*n.x);
 float photon=exp(-abs(r-1.)/max(.005,px));
 float haze=exp(-abs(r-1.)*6.3);
 return tint*beams*(flow*falloff*1.8+haze*.85)
        +mix(tint,vec3(1.),.56)*(filament*falloff*.85+photon*1.56)*beams;
}
`;

// A camera-relative sky has no far-plane seam when the diver crosses the floor.
export const firmament = /* glsl */ `
varying vec3 vD;
` + eclipseLight + /* glsl */ `
float starField(vec2 p,float phase){
 vec2 cell=floor(p);
 vec3 h=fract(cell.xyx*vec3(.1031,.1030,.0973));
 h+=dot(h,h.yzx+33.33);
 h=fract((h.xxy+h.yzz)*h.zyx);
 vec2 q=fract(p)-.5+(h.xy-.5)*.71;
 float radius=clamp(.43*length(fwidth(p)),.014,.117);
 float core=exp(-dot(q,q)/(radius*radius));
 float glint=exp(-abs(q.x*q.y)*710.-length(q)*9.);
 return smoothstep(.79,1.,h.z)*(.75+.25*cos(uTime*1.52+phase+61.*h.x))*(core+glint*step(.975,h.z));
}
// Ray intersection with a remote gas giant and a tilted disc of ice.
// The rings pass behind the night side and cast a shadow on the light side.
vec3 planet(vec3 sky,vec3 ray,float a){
 vec3 C=normalize(vec3(-sin(a),.12,-cos(a)));
 float t=dot(C,ray);
 if(t<.78)return sky;
 float R=.213;
 vec3 N=normalize(vec3(.21,1.,.19));
 float h=dot(ray,N);
 float ring=dot(C,N)/(abs(h)<.0001?.0001:h);
 float r=length(ring*ray-C)/R;
 float dist=length(ray*t-C)/R;
 vec3 L=normalize(vec3(.43,.63,.58)+C*.97);
 float glow=exp(-abs(dist-1.)*10.);
 float lit=smoothstep(-.41,.88,dot((ray*t-C)/R,L));
 sky+=vec3(.11,.48,1.)*glow*(.18+lit);
 float surface=t-R*sqrt(max(0.,1.-dist*dist));
 if(dist<1.011){
   vec3 p=(ray*surface-C)/R;
   float lat=dot(N,p);
   float curl=fbm3(5.7*p+vec3(uTime*.015,0.,0.));
   float bands=n3(vec3(11.*lat+.67*curl,3.,4.));
   float clouds=fbm3(19.*p+vec3(0.,5.*lat+curl,0.));
   float flow=.5+.5*sin(87.*lat+4.*curl+clouds*2.);
   vec3 frost=mix(vec3(.085,.19,.66),vec3(.46,.85,.99),.58*bands+.32*clouds+.1*flow);
   float day=pow(max(0.,dot(p,L)),.67);
   float limb=pow(max(0.,1.+dot(p,ray)),3.);
   float shadow=length(p-L*lat/dot(N,L));
   day*=1.-.65*step(lat,0.)*smoothstep(1.19,1.3,shadow)*(1.-smoothstep(2.11,2.19,shadow));
   vec3 world=vec3(.004,.009,.043)+frost*(day*1.05+.022)+vec3(.27,.74,1.)*limb*(.39+lit*2.);
   sky=mix(sky,world,1.-smoothstep(.993,1.01,dist));
 }
 if(ring>0. && r>1.19 && r<2.19 && (dist>1. || ring<surface)){
   float ice=n3(vec3(43.*r,1.,1.))*.57+.16*sin(156.*r)+.24;
   ice*=smoothstep(1.19,1.44,r)*(1.-smoothstep(2.04,2.19,r))*smoothstep(.018,.044,abs(r-1.87));
   vec3 p=(ring*ray-C)/R;
   ice*=mix(.14,1.,smoothstep(.9,1.11,length(p-min(0.,dot(p,L))*L)));
   sky=mix(sky,vec3(.59,.72,1.)*(.54+.31*lit),ice);
 }
 return sky;
}
// Compute extinction and scattered light in front-to-back order. The
// observer's displacement changes the nearby wisps faster than the far dust.
vec3 starCloud(vec3 sky, vec3 d, float age, float fall, float rally){
 vec3 axis=normalize(vec3(.31,.83,-.46));
 float latitude=dot(d,axis);
 vec3 ray=d*3.6+vec3(age*.17,-age*.16,.0);
 float bend=fbm3(ray+vec3(0.,.13*age,2.))-.475;
 float belt=latitude+.46*bend+.13*sin(6.*d.x+age*.19);
 float nearCloud=exp(-abs(belt)*3.7);
 vec3 vapor=vec3(0.);
 float transmission=1.;
 vec3 blue=mix(vec3(.012,.177,.49),vec3(.33,.03,.163),rally);
 vec3 cream=mix(vec3(.28,.75,.89),vec3(1.,.51,.134),rally);
 vec3 ember=mix(vec3(.49,.115,.264),vec3(.86,.136,.053),rally);
 for(int i=0;i<4;i++){
   float layer=float(i);
   vec3 p=ray*(1.4+.5*layer)+bend*1.3+vec3(layer*3.6,0.,layer*2.51);
   p+=.0035*cameraPosition/(1.+layer);
   float curl=fbm3(p);
   float grains=fbm3(p*4.1+curl*3.);
   float filaments=n3(p*32.+grains*4.);
   float h=belt+.17*(curl-.47)+.086*(grains-.46)+.053*(layer-1.5);
   float vein=exp(-abs(h)*16.);
   float density=smoothstep(.33,.69,curl*.48+grains*.39+filaments*.13);
   float lit=smoothstep(.26,.75,grains+.16*(filaments-.5));
   float shine=vein*density*(.29+1.42*lit);
   vec3 scatter=mix(blue,ember,.5+.5*sin(d.z*4.+3.7*curl+layer*.33));
   scatter=mix(scatter,cream,lit*vein);
   vapor+=transmission*scatter*(shine+.13*density*nearCloud);
   transmission*=1.-nearCloud*density*(.36+.42*(1.-lit));
 }
 return sky*transmission+vapor*(.72+.43*fall);
}
// Silhouette a small moon against the ionised edge of the nebula.
vec3 satellite(vec3 sky,vec3 d,vec3 centre,float radius,vec3 rim){
 float facing=dot(d,centre);
 if(facing<.90)return sky;
 vec3 v=(d-centre*facing)/radius;
 float r=length(v);
 float light=smoothstep(-.45,.95,dot(v,normalize(vec3(-.63,.8,.25))));
 sky+=rim*(.16+light)*(.49*exp(-abs(r-1.)*10.)+.13*exp(-abs(r-1.)*2.));
 if(r>1.02)return sky;
 vec3 normal=v-centre*sqrt(max(0.,1.-r*r));
 float crescent=max(0.,dot(normal,normalize(centre+vec3(-.62,.78,.39))));
 float rough=fbm3(normal*9.+.009*uTime);
 vec3 moon=vec3(.003,.006,.018)+rim*(crescent*(.24+.71*rough)+pow(min(r,1.),18.)*(.18+.95*light));
 return mix(moon,sky,smoothstep(.985,1.015,r));
}
void main(){
 vec3 d=normalize(vD);
 float fall=uDescent;
 float age=uTime*.014;
 float violet=.5+.5*sin(.073*uTime-.92);
 vec3 cold=mix(vec3(.016,.57,.97),vec3(.24,.095,.87),violet);
 vec3 edge=mix(vec3(.11,.96,.87),vec3(.84,.19,.61),violet);
 vec3 hue=mix(mix(uMood,vec3(.097,.43,.94),.49),cold,fall);
 vec3 base=mix(vec3(.021,.008,.073),vec3(.003,.026,.065),violet);
 vec3 color=base*(.3+.68*abs(d.y));
 // Gaseous filaments on a warped great circle. Two frequencies drift
 // through one another, carrying a finer dust lane under the bright rim.
 vec3 p=d*3.85+vec3(age,.41*age,-age*.47);
 float fog=fbm3(p);
 float gas=fbm3(p*2.6+1.8*fog);
 float lace=fbm3(p*10.+gas*2.8);
 float band=abs(dot(d,normalize(vec3(.38*cos(age),.74,.42*sin(age))))+.38*(fog-.43)+.15*(gas-.45));
 float plume=exp(-band*4.1)*smoothstep(.23,.87,.38*fog+.45*gas+.27*lace);
 float front=exp(-11.*abs(band-.119+.11*gas+.036*lace));
 float dust=smoothstep(.34,.69,.5*gas+.5*lace);
 color+=hue*(.25*pow(fog,2.)+1.28*plume*plume+.52*front*dust*dust);
 color+=edge*(.25*plume+.51*front*plume)*lace;
 color+=vec3(.39,.041,.47)*pow(gas,3.)*.94;
 color=starCloud(color*.69,d,age,fall,uRally);
 vec2 sky=vec2(atan(d.z,d.x),asin(clamp(d.y,-1.,1.)));
 float stars=starField(sky*87.54,0.)+.47*starField(sky*169.82,4.);
 stars*=1.-smoothstep(.83,.997,abs(d.y));
 float cluster=starField(sky*334.86,9.)*pow(smoothstep(.13,.72,front),2.);
 stars+=cluster*1.2*(1.-smoothstep(.72,.99,abs(d.y)));
 color+=mix(vec3(.43,.76,1.),vec3(1.,.68,.36),gas)*stars*(1.4+4.*plume);
 // Sunlight gathers at the horizon during the rally.
 float zenith=exp(-abs(d.y-.075+.26*(fog-.5))*3.8);
 vec3 heat=mix(vec3(.32,.065,.126),vec3(.87,.106,.042),uIgnition);
 color=mix(color,color*vec3(.74,.53,.94)+heat*zenith*(.135+.71*gas*gas+.26*front)
    +vec3(.108,.013,.094)*fog,uRally);
 vec3 shine=mix(vec3(.14,.5,1.),vec3(1.,.37,.087),uRally);
 color=satellite(color,d,normalize(vec3(.68,.32,-.87)),.118,shine);
 color=satellite(color,d,normalize(vec3(-.54,.45,.77)),.062,shine);
 if(fall>.001){
   color=mix(color,planet(color,d,1.61+.126*sin(uTime*.029)),fall);
   vec3 pole=mix(edge,vec3(.66,.83,1.),.37);
   float radius=.266+.022*sin(uTime*.053);
   vec2 disc=d.xz/radius;
   vec3 halo=eclipseLight(disc,uTime*.16,pole,gas);
   float core=smoothstep(.97,1.02,length(disc));
   vec3 abyss=mix(vec3(.001,.003,.013),color,core)+halo;
   color=mix(color,abyss,fall*smoothstep(.58,.79,-d.y));
   // A much larger, fainter ring receding above the observer.
   float shaft=pow(max(0.,d.y),6.);
   color+=fall*(hue+.09)*shaft*(.09+.51*fog);
   color+=fall*pole*shaft*exp(-abs(length(d.xz)-.315)*69.)*(.1+.93*lace);
 }
 gl_FragColor=vec4(color,1.);
}`;

const metal = /* glsl */ `
uniform mat4 modelMatrix;
varying vec3 N,P;
varying float slot;
void main(){
 vec3 V=normalize(cameraPosition-P),n=normalize(N);
 if(dot(V,n)<0.)n=-n;
 vec3 refl=reflect(-V,n);
 float rim=pow(1.-clamp(dot(n,V),0.,1.),3.);
 float strip=pow(max(0.,1.-abs(refl.y-.41)),17.)+.75*pow(max(0.,1.-abs(refl.x+.32)),28.);
 float gleam=pow(max(0.,dot(refl,normalize(vec3(-.64,.48,.36)))),15.);
 float light=max(0.,dot(n,normalize(vec3(-.57,.76,.31))));
 float gliss=.5+.5*cos(P.y*.91+P.x*.42-uTime*1.85);
 vec3 fire=mix(vec3(1.,.55,.13),vec3(1.,.28,.031),uIgnition);
 vec3 tint=mix(mix(uMood,vec3(.12,.85,1.),.58),fire,uRally);
 vec3 gold=mix(vec3(.11,.23,.49),vec3(.86,.356,.076),uRally);
 vec3 alloy=slot<.5?mix(vec3(.086,.168,.32),vec3(.073,.032,.074),uRally):gold;
 vec3 c=alloy*(.054+.21*light+1.25*strip+1.58*gleam)+rim*.22*tint;
 if(slot>1.5){
   vec3 jewel=mix(tint,mix(vec3(.39,.82,1.),vec3(1.,.78,.32),uRally),step(2.5,slot));
   float facet=.13+.64*light+.43*rim+strip*.6;
   c=jewel*facet*(.46+gliss*1.07+.41*uBeat+.47*uIgnition);
   c+=vec3(.72,.92,1.)*gleam*(.55+gliss);
 }
 float range=length(cameraPosition-P);
 c*=1.-.88*smoothstep(12.,49.,range);
 c*=mix(.58,1.,smoothstep(.04,1.94,P.y)+uDescent*(1.-smoothstep(.04,1.94,P.y)));
 c+=mix(vec3(.027,.068,.16),vec3(.122,.023,.047),uRally)*smoothstep(17.,56.,range);
 #ifdef GATE
   float altitude=abs(modelMatrix[3].y-uFocus.y);
   float alpha=(1.-smoothstep(26.,39.,altitude))*smoothstep(.21,.93,uDescent);
   gl_FragColor=vec4(c,alpha);
 #else
   gl_FragColor=vec4(c,1.);
 #endif
}`;

// The solar limb sits inside the physical instrument. Its rays, convection
// cells and prominences follow the dial in the floor reflection as well.
const photosphere = /* glsl */ `
varying vec2 uvSun;
` + eclipseLight + /* glsl */ `
void main(){
 vec2 p=uvSun/.541;
 float t=uTime*.107;
 float r=length(p);
 float w=max(.0015,fwidth(r));
 vec2 n=p/max(.0001,r);
 float convection=fbm3(vec3(p*3.9,t));
 float rays=n3(vec3(n*28.,t*.51));
 float raylets=n3(vec3(n*129.,t));
 float fire=fbm3(vec3(n*5.8+convection,r*4.-t));
 float d=r-1.;
 float limb=smoothstep(-.032,.009,d);
 float corona=exp(-abs(d)*5.)*mix(.2,1.52,fire);
 float raysOut=limb*exp(-abs(d)*1.98)*pow(rays*.66+raylets*.48,3.);
 float arcs=exp(-56.*abs(d-.24*(fire-.44)-.063*(convection-.38)));
 vec3 ember=mix(vec3(.013,.24,1.),vec3(1.,.148,.022),uRally);
 vec3 pearl=mix(vec3(.29,.9,1.),vec3(1.,.71,.294),uRally);
 vec3 c=ember*(.43*corona+1.64*raysOut+.55*arcs);
 c+=eclipseLight(p,t,mix(ember,pearl,.34),fire);
 // Thin moving crescents and arcs just inside the occulting disc.
 float orbit=abs(r-.845);
 float theta=atan(n.y,n.x+.000001);
 float segment=.5+.5*cos(theta*5.+t);
 float beads=pow(.5+.5*cos(theta*96.-t*2.),12.);
 float marks=exp(-orbit/(w+.002))*(.085+.71*segment*segment);
 marks+=exp(-abs(r-.88)/(w+.006))*beads*.62;
 // A swept spiral inside the ring gives the portal a vanishing point.
 float swirl=1.88*log(.07+r)-t*.39;
 vec2 spun=mat2(cos(swirl),sin(swirl),-sin(swirl),cos(swirl))*p;
 float curtain=fbm3(vec3(spun*6.2,t*.17));
 float haze=smoothstep(.37,.79,curtain)*(.25+.75*fire);
 float smallStars=pow(n3(vec3(spun*103.,.7)),20.);
 vec3 violet=mix(vec3(.22,.082,.63),vec3(.31,.047,.23),uRally);
 c+=(violet*haze*.63+pearl*smallStars*1.2)*(1.-limb)*smoothstep(.19,.86,r);
 c+=pearl*marks;
 float line=exp(-abs(p.y+.03)*104.)*exp(-abs(p.x)*.8);
 c+=pearl*line*uIgnition*.28;
 vec3 core=mix(vec3(.002,.008,.035),vec3(.012,.003,.029),uRally);
 c+=core*(.38+.86*convection)+ember*(.028+.27*pow(min(1.,r),8.))*fire*(1.-limb);
 gl_FragColor=vec4(c*(.73+.08*uBeat),1.-smoothstep(1.34,3.19,r));
}`;

export class Sanctum extends T.Group {
  private spireScale = { value: 1 };
  private dial = new T.Group();
  private crown = new T.Group();
  private columns = new T.Group();
  private dive = new T.Group();
  private gates: T.Mesh[] = [];
  private destroyed = false;
  constructor(u: Uniforms, common: string, noise: string) {
    super();
    this.add(this.dial, this.columns, this.crown, this.dive);
    const sun = new T.Mesh(
      new T.PlaneGeometry(3.5, 3.5),
      new T.ShaderMaterial({
        uniforms: u,
        transparent: true,
        depthWrite: false,
        vertexShader: `varying vec2 uvSun; void main(){uvSun=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
        fragmentShader: common + noise + photosphere,
      }),
    );
    sun.renderOrder = -3;
    sun.position.z = -0.045;
    this.dial.add(sun);
    new GLTFLoader().load(
      orreryUrl,
      (asset) => {
        const model = asset.scene;
        const dial = model.getObjectByName("Meridian") as T.Mesh;
        const pier = model.getObjectByName("Canticle") as T.Mesh;
        for (const mesh of [dial, pier]) (mesh.material as T.Material).dispose();
        if (this.destroyed) {
          dial.geometry.dispose();
          pier.geometry.dispose();
          return;
        }
        const gilding = new T.ShaderMaterial({
          uniforms: { ...u, uSpireScale: this.spireScale },
          side: T.DoubleSide,
          vertexShader: `uniform float uSpireScale; varying vec3 N,P;varying float slot;
       void main(){
         mat4 m=modelMatrix;
         #ifdef USE_INSTANCING
           m=m*instanceMatrix;
           // Enlarge each spire about its foot, keeping the corridor clear.
           m[0].xyz*=uSpireScale;
           m[1].xyz*=uSpireScale;
           m[2].xyz*=uSpireScale;
         #endif
         P=(m*vec4(position,1.)).xyz;
         N=mat3(m)*normal;slot=uv.x;
         gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
       }`,
          fragmentShader: common + metal,
        });
        this.dial.add(new T.Mesh(dial.geometry, gilding));
        this.crown.add(new T.Mesh(dial.geometry, gilding));
        const spires = new T.InstancedMesh(pier.geometry, gilding, 28);
        const frame = new T.Object3D();
        for (let i = 0; i < 28; i++) {
          const a = ((i + 0.5) * Math.PI) / 14;
          const radius = 20 + 5 * Math.cos(4 * a);
          frame.position.set(radius * Math.sin(a), -0.5, -radius * Math.cos(a));
          frame.rotation.set(0, -a, 0);
          frame.scale.setScalar((0.69 + 0.31 * Math.cos(i * 2.75)) * (8 + 17 * Math.abs(Math.sin(a))));
          frame.updateMatrix();
          spires.setMatrixAt(i, frame.matrix);
        }
        this.columns.add(spires);
        const rings = new T.ShaderMaterial({
          uniforms: u,
          vertexShader: gilding.vertexShader,
          fragmentShader: gilding.fragmentShader,
          defines: { GATE: 1 },
          side: T.DoubleSide,
          transparent: true,
          forceSinglePass: true,
          depthWrite: false,
        });
        for (let i = 0; i < 3; i++) {
          const gate = new T.Mesh(dial.geometry, rings);
          gate.renderOrder = -2;
          this.dive.add(gate);
          this.gates.push(gate);
        }
      },
      undefined,
      () => {
        /* Retain the solar disc and the filament field offline. */
      },
    );
    this.lightCurtains(u, common, noise);
    this.weave(u, common);
    this.wings(u, common);
  }
  dispose() {
    this.destroyed = true;
  }

  // Two ranks of narrow curtains stand between the spires. Each strip
  // faces the active camera (also the camera mirrored under the water).
  private lightCurtains(u: Uniforms, common: string, noise: string) {
    const sheet = new T.PlaneGeometry(1, 1);
    const geo = new T.InstancedBufferGeometry();
    geo.index = sheet.index;
    geo.setAttribute("position", sheet.attributes.position);
    geo.setAttribute("uv", sheet.attributes.uv);
    geo.instanceCount = 42;
    const mat = new T.ShaderMaterial({
      uniforms: u, transparent: true, depthWrite: false, blending: T.AdditiveBlending,
      side: T.DoubleSide, forceSinglePass: true,
      vertexShader: common + /* glsl */ `
        varying vec2 v;
        varying float id,cover;
        void main(){
          id=float(gl_InstanceID);
          float nearRow=step(id,13.5);
          float a=mix((id-14.)/28.,id/14.,nearRow)*6.2831853;
          float radius=mix(16.8+4.*cos(4.*a),8.9+.8*cos(3.*a),nearRow);
          vec3 foot=vec3(radius*sin(a),.014,-radius*cos(a));
          float h=uv.y;
          float peak=9.+8.*(.5+.5*cos(11.3*id));
          vec3 pos=foot+vec3(.04*h*h*foot.x,h*peak,0.);
          vec3 right=normalize(vec3(viewMatrix[0][0],0.,viewMatrix[2][0])+vec3(.0001));
          pos+=right*(uv.x-.5)*mix(2.95,1.5,nearRow)*(1.+h);
          v=uv;
          vec4 mv=viewMatrix*vec4(pos,1.);
          vec3 focus=(viewMatrix*vec4(uFocus,1.)).xyz;
          cover=smoothstep(.8,3.7,focus.z-mv.z)*mix(.83,1.,nearRow);
          gl_Position=projectionMatrix*mv;
        }`,
      fragmentShader: common + noise + /* glsl */ `
        varying vec2 v;
        varying float id,cover;
        void main(){
          float x=abs(2.*v.x-1.);
          float h=v.y;
          float phase=uTime*.19+id*23.4;
          float grain=n3(vec3(48.*v.x,id,phase));
          float flow=n3(vec3(7.*v.x,h*3.-phase,id));
          float ray=exp(-x*6.)*(.38+grain*grain*1.37)+.079*exp(-x*1.9);
          float beam=ray*pow(1.-h,2.)*(.11+.44*flow)+exp(-x*74.-h*6.)*.52;
          float pool=exp(-x*3.-h*54.)*1.49;
          vec3 tint=mix(vec3(.023,.54,1.),vec3(1.,.233,.035),uRally);
          vec3 light=mix(tint,vec3(1.),.42*exp(-x*15.));
          float shift=.77+.23*cos(phase*2.);
          gl_FragColor=vec4(light*(beam+pool)*shift*cover*(1.-smoothstep(.83,1.,x)),1.);
        }`,
    });
    const curtain = new T.Mesh(geo, mat);
    curtain.renderOrder = -2;
    curtain.frustumCulled = false;
    this.columns.add(curtain);
  }

  private corona = new T.Group();
  private wings(u: Uniforms, common: string) {
    // Pairs of arched vanes open in a wave from the shoulder line. Their
    // root is behind the spine, leaving a clear silhouette around both hands.
    const mat = new T.ShaderMaterial({
      uniforms: u,
      transparent: true,
      side: T.DoubleSide,
      forceSinglePass: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      vertexShader:
        common +
        `
       varying vec2 ribbon;
       varying float index;
       void main(){
         float id=float(gl_InstanceID);
         float side=mod(id,2.)*2.-1.;
         float i=floor(id*.5)/20.;
         float x=uv.x,w=uv.y*2.-1.;
         float curve=sin(3.141593*x);
         float wind=sin(uTime*1.07-4.*x-3.*i);
         float k=smoothstep(.015+.36*i,.61+.39*i,uIgnition);
         float width=(.08+.27*x)*pow(max(0.,curve),.61);
         float sweep=k*(3.95+3.78*sin(2.37*i+.35));
         float broad=x*sweep;
         float lift=x*x*k*(7.19-8.6*i);
         vec3 v=vec3(side*(.23+broad+.48*curve-.54*x*w*width),
           1.56+lift+curve*(1.52-i+.24*wind)+w*width,
           -.84-.24*x-.98*curve+.48*x*wind-i*.48);
         ribbon=vec2(x,w);index=i;
         gl_Position=projectionMatrix*modelViewMatrix*vec4(v,1.);
       }`,
      fragmentShader:
        common +
        `
       varying vec2 ribbon;
       varying float index;
       void main(){
         float x=ribbon.x,w=abs(ribbon.y);
         float ripple=pow(.5+.5*cos(10.*x+index*5.-3.*uTime),6.);
         float barb=.5+.5*sin(119.*x-w*8.+index*20.);
         float thread=exp(-w*15.)+.63*exp(-abs(w-.91)*24.);
         float light=(.17+.18*barb+.95*thread)*(1.-.57*w);
         light*=smoothstep(.02,.39,x)*(1.-smoothstep(.92,1.,x))*(.75+1.21*ripple);
         vec3 tint=mix(vec3(1.,.065,.022),vec3(1.,.63,.12),x+.06*barb);
         tint=mix(tint,vec3(1.,.87,.49),thread*.76);
         gl_FragColor=vec4(tint*light*uIgnition*(.76+.74*uBeat),1.);
       }`,
    });
    const g = new T.InstancedBufferGeometry();
    const sheet = new T.PlaneGeometry(1, 1, 48, 4);
    g.index = sheet.index;
    g.setAttribute("position", sheet.attributes.position);
    g.setAttribute("uv", sheet.attributes.uv);
    g.instanceCount = 42;
    const wings = new T.Mesh(g, mat);
    wings.frustumCulled = false;
    this.corona.add(wings);
    this.add(this.corona);
  }
  private silks = new T.Group();
  private weave(u: Uniforms, common: string) {
    this.add(this.silks);
    // Wide, double-curved ribbons. Fine lines share a sheet, so they cannot
    // sort against one another. The field turns slowly around the fall axis.
    const material = new T.ShaderMaterial({
      uniforms: u,
      transparent: true,
      side: T.DoubleSide,
      depthWrite: false,
      forceSinglePass: true,
      blending: T.AdditiveBlending,
      vertexShader:
        common +
        `
       varying vec2 v;varying float strand,range;
       void main(){
         strand=float(gl_InstanceID);
         float i=strand;
         float a=uv.x*6.2831853;
         float k=uv.y;
         float h=uTime*.19+i*4.197;
         float twist=1.71*sin(a*2.+h)+.84*cos(3.*a-i+h*.3);
         float r=6.9+2.7*i+k*(1.66+sin(a*3.-h))+.72*twist;
         float y=8.*sin(a+h*.32)+3.*cos(a*3.-h*.71)+6.8*(k-.5)*cos(2.*a+h)+1.5*twist;
         vec3 pos=vec3(cos(a)*r,y,sin(a)*r);
         if(uDescent<.01){
           float g=uv.x;
           float side=mod(i,2.)*2.-1.;
           float layer=floor(i*.5);
           float width=sin(g*3.14159);
           float wave=sin(g*6.28+uTime*.53+layer*1.21);
           float sweep=1.5*(k-.5)*width;
           pos=vec3(side*(.91+g*g*15.+g*4.1+.44*wave+sweep),
             .27+g*(5.7+2.79*layer)+width*(1.94+wave*.85+sweep*(1.+.8*wave)),
             -1.74-layer*2.-g*3.+width*wave*2.6);
           pos*=mix(.72,1.,uRally);
         }
         v=uv;
         vec4 view=modelViewMatrix*vec4(pos,1.);
         range=-view.z;
         gl_Position=projectionMatrix*view;
       }`,
      fragmentShader:
        common +
        `
       varying vec2 v;varying float strand,range;
       void main(){
         float a=6.2831853*v.x;
         float tide=uTime*.43+strand*7.;
         float k=v.y;
         float line=k*26.+.95*sin(3.*a-tide+3.*k)+.41*sin(5.*a+8.*k+tide);
         float edge=abs(fract(line)-.5);
         float aa=max(.014,fwidth(line));
         float wire=(1.-smoothstep(.014,.048+aa,edge))*.099/max(.073,aa);
         float filigree=.58+.42*sin(floor(line)*24.+tide+2.*a);
         float peak=exp(-13.*abs(k-.5-.33*sin(a*2.+tide)));
         float curl=pow(.5+.5*cos(2.*a+5.*k-tide),5.);
         float phase=.5+.5*sin(strand*1.3+k*2.+uTime*.066);
         vec3 tint=mix(vec3(.04,.87,1.),vec3(.62,.094,1.),phase);
         tint=mix(tint,mix(vec3(1.,.097,.012),vec3(1.,.73,.21),phase),uRally);
         float light=(wire*filigree+.044+.23*peak)*(.33+curl*1.53);
         float fade=mix(sin(v.x*3.14159),smoothstep(.27,.74,uDescent),step(.01,uDescent));
         light*=.71*fade*sin(k*3.14159)*smoothstep(.5,3.8,range)*(.66+.78*uIgnition+.63*uEnergy);
         gl_FragColor=vec4((tint+.19*peak)*light,1.);
       }`,
    });
    const geo = new T.InstancedBufferGeometry();
    const plane = new T.PlaneGeometry(1, 1, 192, 14);
    geo.index = plane.index;
    for (const [name, attr] of Object.entries(plane.attributes)) geo.setAttribute(name, attr);
    geo.instanceCount = 6;
    const sheet = new T.Mesh(geo, material);
    sheet.frustumCulled = false;
    sheet.renderOrder = -1;
    this.silks.add(sheet);
  }
  update(time: number, focus: T.Vector3, rally: boolean, depth: number, ignition: number, altitude = 0) {
    const scale = rally ? RALLY_SCALE : 1;
    this.spireScale.value = scale;
    this.corona.scale.setScalar(scale);
    this.corona.position.y = altitude + 1.56 * (1 - scale);
    const down = depth > 0.01;
    this.corona.visible = rally && ignition > 0.01;
    this.dial.visible = this.columns.visible = this.crown.visible = !down;
    this.dive.visible = down;
    this.silks.position.set(0, down ? focus.y : 0, 0);
    this.silks.rotation.y = down ? 0.051 * time : 0;
    this.silks.visible = down ? depth > 0.27 : true;
    this.silks.scale.setScalar(down ? 1 + 2.6 * (1 - depth) : scale);
    if (!down) {
      this.dial.position.set(0, rally ? 4.15 + ignition * 1.4 + altitude : 4.57, rally ? -8.6 : -11);
      this.dial.scale.setScalar(rally ? scale * (6.84 + ignition * 1.46) : 5.92);
      this.dial.rotation.z = (time * Math.PI) / 90;
      this.crown.position.set(0, rally ? 0.042 : 0.069, 0);
      this.crown.rotation.set(-Math.PI / 2, 0, (-time * Math.PI) / 60);
      this.crown.scale.setScalar(rally ? scale * (3.66 + ignition * 0.47) : 7.79);
    } else {
      this.gates.forEach((gate, i) => {
        const phase = (time / 29 + i / 3) % 1;
        const reach = phase * 80 - 40;
        gate.position.set(0, focus.y + reach, 0);
        gate.rotation.set(-Math.PI / 2 + 0.34 * Math.sin(time * 0.13 + i), 0, time * 0.07 + i);
        gate.scale.setScalar(
          10.8 +
            4 * Math.cos(i * 4 + time * 0.082) +
            29 * (1 - depth) +
            7 * T.MathUtils.smoothstep(Math.abs(reach), 27, 40),
        );
      });
    }
  }
}
