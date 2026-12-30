// A deforming droplet. The two transverse axes compensate for compression
// along the impact normal. Lighting follows the displaced surface, while the
// quote remains on a stable plane inside it.
export const SPHERE_VERT = /* glsl */ `
uniform float uTime, uSeed, uHitAge, uWobble, uHover;
uniform vec3 uImpact, uFlow, uPull;
uniform mat3 uStrain;
uniform vec4 uPads[3];
varying vec3 vN, vV, vD;
varying float vRipple;
vec3 shape(vec3 n){
  float f=dot(n,uImpact);
  vec3 p=n+uStrain*n;
  float speed=length(uFlow);
  vec3 axis=uFlow/max(.001,speed);
  float stream=dot(n,axis);
  float k=min(speed*.019,.092);
  p+=k*(1.5*axis*stream-.5*n);
  float tip=dot(n,uPull)/max(.001,length(uPull));
  p+=uPull*(smoothstep(-.16,1.,tip)-.21);
  p-=n*length(uPull)*.22*(1.-tip*tip);
  // Travelling capillary wave and a slight trailing taper.
  float a=2.8*uTime+uSeed*8.;
  float wave=sin(7.*(1.-f)-19.*uHitAge)*.019*uWobble;
  float taper=-.57*k*stream*stream*stream;
  float swell=.013*sin(3.7*n.y+2.5*n.x+a)+.008*cos(4.*n.z-3.3*n.x+a*.61);
  p+=n*(wave+taper+swell);
  p*=1.+uHover*.032;
  // Flatten just the wetted cap. A smooth minimum gives it a rounded
  // shoulder and pushes displaced liquid out around the contact patch.
  for(int i=0;i<3;i++){
    vec4 pad=uPads[i];
    if(pad.w<=0.) continue;
    float h=dot(p,pad.xyz);
    float spread=smoothstep(0.,.04,pad.w);
    float bulge=pad.w*.48*smoothstep(-.4,.42,h);
    p+=(p-h*pad.xyz)*bulge;
    float gap=1.-pad.w-h;
    float shoulder=.19+.38*pad.w;
    float k=max(0.,shoulder-abs(gap));
    p-=pad.xyz*(max(-gap,0.)+.25*k*k/shoulder)*spread;
  }
  return p;
}
void main(){
  vec3 n=normalize(normal);
  vec3 tangent=normalize(cross(n,abs(n.y)>.95?vec3(1.,0.,0.):vec3(0.,1.,0.)));
  vec3 p=shape(n);
  vec3 dx=shape(normalize(n+.008*tangent))-p;
  vec3 dy=shape(normalize(n+.008*cross(n,tangent)))-p;
  vN=normalize(normalMatrix*cross(dx,dy));
  vec4 mv=modelViewMatrix*vec4(p,1.);
  vV=-mv.xyz;
  vD=mat3(modelViewMatrix)*p/length(modelViewMatrix[0].xyz);
  vRipple=uWobble*exp(-4.*abs(1.-dot(n,uImpact)-uHitAge*2.8));
  gl_Position=projectionMatrix*mv;
}
`;

export const SPHERE_FRAG = /* glsl */ `
uniform sampler2D uLogo,uCaption,uSurface;
uniform float uSurfaceMix;
uniform float uGhost,uHasLogo,uGlowAmt,uTime,uSeed,uHover,uPulse,uDim;
uniform vec3 uTint,uGlow;
uniform mat4 modelMatrix;
varying vec3 vN,vV,vD;
varying float vRipple;
float sq(float x){return x*x;}
float spot(vec2 q,vec2 stretch){
  vec2 p=q*stretch;
  return exp(-dot(p,p));
}
void main(){
  // View-local tangent frame keeps the quote facing the observer as the
  // camera orbits. The refraction and the reflected light use the deformed skin.
  vec3 front=normalize(vV+vD*length(modelMatrix[0].xyz));
  vec3 right=normalize(cross(vec3(0.,1.,0.),front));
  vec2 d=vec2(dot(vD,right),dot(vD,cross(front,right)));
  vec3 N=normalize(vN), V=normalize(vV);
  vec3 R=reflect(-V,N);
  vec3 T=refract(-V,N,.69);
  float f=clamp(dot(N,V),0.,1.);
  float rim=1.-f;
  float a=atan(d.y,d.x+.0001);
  float t=uTime*.39+uSeed;
  float hit=uHover+.7*uPulse+vRipple;
  float r=length(d);
  vec3 ink=uGlow*uGlow;
  vec3 brand=uTint/max(.17,max(max(uTint.r,uTint.b),uTint.g));
  vec3 glass=mix(mix(brand,vec3(.08,.37,.62),.22),ink,.27);
  vec3 film=.54+.46*cos(vec3(.4,2.5,4.6)+8.4*f+1.6*sin(3.*a+t));
  vec3 polar=mix(vec3(.15,.9,1.),vec3(.64,.34,1.),.5+.5*cos(a*2.-t));
  // Light passing through the back shell is attenuated through the thick
  // centre. The inner sheet has a separate, spectrally split edge.
  vec3 col=vec3(.0014,.005,.016)+glass*(.024+.13*rim+.16*rim*rim);
  // Two distinct depths inside the gel. Refraction and view parallax move
  // the embedded inclusions more slowly than the outer meniscus.
  vec2 offset=fract(vec2(uSeed*.371,uSeed*.689));
  vec2 samplePos=offset+.24*(d+.42*T.xy+.11*V.xy);
  vec3 pocket=texture2D(uSurface,samplePos+vec2(.0,-uTime*.0014)).rgb;
  vec3 core=texture2D(uSurface,offset+.19*(d+.8*T.xy-.16*V.xy)).rgb;
  float sugar=(pocket.r*.68+core.r*.32-.46)*uSurfaceMix;
  float zest=smoothstep(.53,.88,pocket.r)*uSurfaceMix;
  float juice=.5+.5*sin(5.2*d.y+2.7*d.x+3.*sugar+.75*sin(4.8*T.x+t));
  vec3 fruit=mix(brand,brand*brand,.39);
  vec3 nectar=mix(fruit,vec3(1.,.28,.052),smoothstep(.32,.95,brand.r)*.35);
  vec3 pulp=mix(nectar,glass,juice*.55);
  float shell=exp(-sq((r-.74)*5.));
  col+=pulp*(.065+shell*(.17+.17*juice+.41*sugar+.14*zest));
  col+=mix(pulp,vec3(1.,.7,.32),.16)*.51*zest*shell;
  float gas=pocket.g;
  // Veiling at the front of the lens keeps small inclusions behind the type.
  float veil=smoothstep(.47,.81,r)*(1.-smoothstep(.86,1.,r));
  float clarity=.024+.48*veil;
  vec2 sides=vec2(dFdx(gas),dFdy(gas));
  float pearl=smoothstep(.17,.58,gas)*uSurfaceMix*clarity;
  float lip=exp(-sq((gas-.41)*4.))*pearl;
  col*=1.-.54*pearl;
  col+=vec3(.7,.91,1.)*(lip*.25+max(0.,dot(sides,vec2(.88,-.9)))*pearl*.83);
  col+=pulp*core.g*uSurfaceMix*.10;
  col+=nectar*exp(-sq((r-.69)*5.5))*smoothstep(-.4,.85,-d.y)*.31;
  col+=mix(brand,vec3(1.,.81,.46),.2)*zest*shell*.31;
  // Reflected ribs of the outer gallery curve around the grazing edge.
  float arc=atan(R.y,R.x+.0001)+t*.034;
  float flutes=smoothstep(.07,.21,abs(sin(arc*24.)));
  float enamel=exp(-sq((f-.54-.055*sin(arc*2.))*40.));
  col+=mix(polar,vec3(.99,.9,.82),.58)*flutes*enamel*(.21+.15*cos(arc*3.));
  float caustic=.57+.43*sin(5.*a+t+.8*sin(8.*T.x+uTime*.43));
  float band=f-.49-.033*sin(3.*a+t);
  col+=glass*exp(-sq(band*8.))*(.06+.22*caustic);
  col+=mix(brand,polar,.55)*exp(-sq(band*35.))*(.07+.45*caustic);
  col+=film*.18*exp(-sq((band+.042)*50.));
  col+=polar*exp(-sq((f-.28)*28.))*(.17+.22*caustic);
  col+=ink*(.34+1.65*uGlowAmt)*exp(-sq((f-.175)*15.));
  col+=mix(ink,polar,.32)*pow(rim,8.)*(1.34+hit);
  // Reflected softbox, arched skylight and high-energy pin lights. Analytic
  // lights avoid extra scene draws per company.
  vec2 q=d-vec2(-.39+.027*sin(t),.61);
  q.y+=.19*q.x*q.x;
  q=mat2(.85,-.527,.527,.85)*q;
  col+=vec3(.58,.84,1.)*(spot(q,vec2(3.4,11.))*.21+spot(q,vec2(6.,22.))*.64);
  col+=vec3(.92,.99,1.)*spot(q-vec2(.062,.017),vec2(7.,62.))*.69;
  col+=vec3(.88,.96,1.)*spot(q+vec2(.105,-.013),vec2(25.,31.))*2.4;
  float clearcoat=spot(q+vec2(.018,.006),vec2(5.4,21.));
  col+=vec3(.98,.99,1.)*smoothstep(.43,.75,clearcoat)*1.06;
  col+=vec3(.97,1.,1.)*spot(q+vec2(.24,.04),vec2(42.,55.))*1.57;
  col+=polar*spot(d-vec2(.72,.31),vec2(18.,5.))*.32;
  col+=vec3(.82,.98,1.)*spot(d-vec2(.69,.408),vec2(39.,19.))*.98;
  col+=vec3(.82,.98,1.)*spot(d-vec2(.64,.494),vec2(67.,54.))*1.7;
  float arch=R.y-.57+.14*R.x+.05*sin(6.*R.x+t);
  col+=vec3(.56,.82,1.)*exp(-sq(arch*20.))*smoothstep(.24,.62,rim)*.66;
  float pool=d.y+.79-.54*d.x*d.x+.018*cos(8.*d.x+t);
  col+=mix(glass,polar,.55)*exp(-sq(pool*22.)-sq(d.x*1.95))*.76;
  col+=vec3(.91,.96,1.)*exp(-sq(pool*67.)-sq((d.x-.25)*6.))*.84;
  col+=mix(glass,ink,.45)*hit*pow(rim,.8)*1.3;
  // Glass medallion and a shadow cast onto the recessed quote plane.
  vec2 seal=d-vec2(.0,.375);
  float radius=length(seal);
  float aa=max(.005,fwidth(radius));
  float badge=1.-smoothstep(.221-aa,.221+aa,radius);
  vec4 logo=texture2D(uLogo,seal/.433+.5);
  float luminance=dot(uTint,vec3(.2126,.7152,.0722));
  vec3 backing=luminance>.46 ? vec3(.006,.017,.038) : vec3(.84,.91,.99);
  col*=1.-.67*spot(seal+vec2(0.,.04),vec2(3.8));
  col=mix(col,mix(backing,logo.rgb,logo.a*uHasLogo),badge);
  col+=mix(glass,vec3(.84,.95,1.),.36)*exp(-sq((radius-.239)/max(aa,.009)))*(.52+seal.y);
  float shade=(1.-smoothstep(.38,.85,r))*(1.-smoothstep(.0,.14,d.y));
  col=mix(col,vec3(.001,.003,.012)+glass*.019,shade*.90);
  vec2 textUV=(d+vec2(0.,.272))/vec2(1.58,.79)+.5;
  vec4 caption=texture2D(uCaption,textUV);
  col=mix(col,caption.rgb*1.3,caption.a*(1.-step(.5,max(abs(textUV.x-.5),abs(textUV.y-.5)))));
  col=mix(col,col*.09+vec3(.002,.005,.018),uDim);
  gl_FragColor=vec4(col,uGhost*mix(.85+.15*rim,1.,max(badge,caption.a)));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
/* A soft additive halo behind each sphere, in the colour of its move. */
export const HALO_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  vec2 scale = vec2(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz));
  mv.xy += position.xy * scale;
  gl_Position = projectionMatrix * mv;
}
`;

export const HALO_FRAG = /* glsl */ `
uniform vec3 uGlow;
uniform float uAmt;
varying vec2 vUv;
void main() {
  float d = length(vUv - 0.5) * 2.0;
  float a = (1. - smoothstep(0.36, 1.0, d)) * smoothstep(0.26, 0.5, d);
  gl_FragColor = vec4(uGlow * a * uAmt * .68, 1.0);
}
`;

// Shared noise for the refracted star field.
const SKY_NOISE = /* glsl */ `
float hash(vec2 p){
  vec3 q=fract(p.xyx*vec3(.1031,.103,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float noise(vec2 p){
  vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y);
}
`;

export const SKY_VERT = SKY_NOISE + /* glsl */ `
varying vec2 vUv;
varying vec3 vWaterLight;
uniform vec4 uWaves[4];
uniform float uRadii[4], uTime;
uniform vec2 uRes;
void main(){
  vec2 aspect=vec2(uRes.x/uRes.y,1.);
  vec2 offset=vec2(0.);
  // Evaluate refraction on the background mesh, not once per display pixel.
  for(int i=0;i<4;i++){
    float age=uTime-uWaves[i].w;
    if(age<0.||age>1.25||uRadii[i]<=0.) continue;
    vec4 proj=projectionMatrix*viewMatrix*vec4(uWaves[i].xyz,1.);
    if(proj.w<1.) continue;
    float radius=projectionMatrix[1].y*uRadii[i]/proj.w;
    vec2 q=(position.xy-proj.xy/proj.w)*aspect/radius;
    float d=length(q);
    float delta=d-.85*(.07+2.8*(1.-exp(-1.9*age)));
    float wave=sin(delta*8.)*exp(-2.7*abs(delta))*smoothstep(0.,.08,age);
    offset+=q/max(d,.1)*radius*wave*(1.-smoothstep(.1,1.25,age));
  }
  vUv=uv+offset*.078/aspect;
  vec2 p=(vUv-.5)*aspect;
  float t=uTime*.33;
  float a=(p.x+.09)/(1.61-vUv.y);
  vWaterLight=vec3(noise(vec2(a*12.+t*.38,t*.51)),noise(vec2(a*37.-t*.41,t*.42)),
                   noise(p*vec2(3.,4.)+vec2(t*.12,t*.25)));
  gl_Position=vec4(position.xy,.9999,1.);
}
`;

export const SKY_FRAG = SKY_NOISE + /* glsl */ `
uniform float uTime;
uniform vec2 uRes;
varying vec3 vWaterLight;
uniform vec3 uMood;
varying vec2 vUv;
float dust(vec2 p) {
  mat2 m=mat2(1.68,1.18,-1.18,1.68);
  float v=.0, amp=.54;
  for(int j=0;j<5;j++){
    v+=amp*noise(p);
    p=m*p+.15;
    amp*=.51;
  }
  return v;
}
void main(){
  float t=uTime*.019;
  vec2 p=(vUv-.5)*vec2(uRes.x/max(uRes.y,1.),1.);
  p.x-=uRes.x>930. && uRes.y>460. ? 136./uRes.y : 0.;
  vec2 q=mat2(.954,-.30,.30,.954)*p;
  float haze=dust(q*vec2(3.,7.)+vec2(t,-t*.5));
  float plume=dust(q*vec2(5.,15.)+vec2(haze*1.5,t+haze));
  float y=q.y+.13*sin(3.7*q.x+t)+.26*(haze-.5);
  float g=exp(-abs(y)*6.);
  vec3 cloud=mix(vec3(.10,.24,.88),vec3(.01,.81,.94),smoothstep(-.48,.62,q.x+plume*.39));
  cloud=mix(cloud,vec3(.68,.15,.88),smoothstep(.05,.62,-q.x+y));
  vec3 col=vec3(.008,.019,.054)+vec3(.014,.026,.059)*haze;
  col+=cloud*(.042+.67*g)*pow(max(.0,plume),2.25)*(.47+haze);
  col+=vec3(.36,.52,1.)*g*g*pow(plume,5.)*2.8;
  // Two faint diffraction arcs from the outer halo of the cluster.
  float d=length(q*vec2(.72,1.));
  col+=mix(uMood,cloud,.75)*(.05*exp(-abs(d-.46)*83.)+.028*exp(-abs(d-.49)*245.));
  col+=vWaterLight.z*.013;
  col*=1.-.56*smoothstep(.29,.78,length(p*vec2(.76,1.)));
  gl_FragColor=vec4(col,1.);
}
`;
export const STAR_VERT = /* glsl */ `
uniform float uTime,uPx;
attribute float aSize,aSeed;
varying float vAlpha,vSize;
void main(){
  vec3 p=position;
  p.x+=sin(uTime*.44+aSeed*86.)*41.;
  p.y=mod(p.y+uTime*(18.+aSeed*69.)+1500.,3000.)-1500.;
  vec4 mv=modelViewMatrix*vec4(p,1.);
  float tw=.67+.33*sin(uTime*(.57+aSeed*1.71)+aSeed*39.);
  vAlpha=tw*(1.-smoothstep(4200.,6200.,-mv.z))*smoothstep(230.,1550.,-mv.z);
  vAlpha*=1.-smoothstep(1220.,1500.,abs(p.y));
  vSize=aSize;
  gl_PointSize=clamp(aSize*uPx*(2450./max(310.,-mv.z)),1.,30.*uPx);
  gl_Position=projectionMatrix*mv;
}
`;

export const STAR_FRAG = /* glsl */ `
varying float vAlpha,vSize;
void main(){
  vec2 q=gl_PointCoord*2.-1.;
  float r=length(q);
  if(r>1.)discard;
  float a=exp(-5.*r*r);
  if(vSize>7.){

    a=.18*exp(-5.*r)+exp(-56.*r*r)+.21*exp(-abs(q.x*q.y)*145.-4.*r);
  }
  gl_FragColor=vec4(vec3(.58,.84,1.)*a*vAlpha,1.);
}
`;
