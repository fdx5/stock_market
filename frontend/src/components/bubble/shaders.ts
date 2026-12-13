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
uniform sampler2D uLogo,uCaption;
uniform float uHasLogo,uGlowAmt,uTime,uSeed,uHover,uPulse,uDim;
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
  vec3 N=normalize(vN),V=normalize(vV);
  vec3 R=reflect(-V,N);
  float facing=clamp(dot(N,V),0.,1.);
  float rim=1.-facing;
  float a=atan(N.y,N.x+.00001);
  float t=uTime*.71+uSeed;
  float caustic=sin(3.*a+t+2.7*R.y)+.52*cos(7.*a-t);
  vec3 film=.53+.47*cos(vec3(.0,2.09,4.18)+4.8*rim+3.*a+.8*caustic+t*.42);
  vec3 ink=uGlow*uGlow;
  // The entire liquid volume is dyed with the dominant logo colour.
  // Keep the quote colour in a narrow, independent line on the outer rim.
  vec3 light=mix(uTint,film,.07);
  float tint=.49+.58*uGlowAmt;
  float pool=spot(vec2(N.x+.23,N.y-.3),vec2(1.5,2.9));
  float depth=.19+.22*pool+.57*rim+.08*(1.-N.y);
  vec3 col=vec3(.002,.004,.009)+uTint*depth;
  col+=light*.13*exp(-sq((rim-.50)*7.2))*(.53+.36*caustic);
  // A thick liquid lens. The lower edge gathers refracted light from above.
  float edge=exp(-sq((facing-.18)*17.));
  float inner=exp(-sq((facing-.41+.03*caustic)*25.));
  float crescent=spot(vec2(N.x+.12,N.y+.80+.44*N.x*N.x),vec2(1.8,19.));
  col+=ink*tint*edge*1.85+light*inner*.51+film*.09*rim*rim;
  col+=mix(uTint,vec3(.68,.93,1.),.32)*crescent*.72;
  col+=vec3(.68,.94,1.)*pow(rim,12.)*1.46;
  // Moving window reflections and a pin light mirrored in the water.
  vec2 r=R.xy;
  // The reflected horizon bends around the shoulders of the drop.
  float surface=r.y-.39+.07*sin(8.*r.x+t)+.025*cos(18.*r.x-t*1.7);
  float window=exp(-sq((r.x+.27)*1.38))*smoothstep(.08,.72,rim);
  col+=vec3(.28,.72,.98)*window*(exp(-sq(surface*14.))*.44+.09*exp(-sq(surface*3.)));
  float wave=r.y+.63+.09*cos(r.x*8.+t*.7)+.04*cos(17.*r.x-t);
  col+=light*exp(-sq(wave*23.))*smoothstep(.21,.58,rim)*.63;
  col+=vec3(.48,.81,1.)*spot(N.xy-vec2(.62,.47),vec2(36.,31.))*2.7;
  float soft=spot(r-vec2(-.54,.74),vec2(2.3,6.));
  float flare=spot(r-vec2(-.48,.79),vec2(5.,17.));
  float strip=spot(vec2(r.x-.87+.46*r.y*r.y,r.y-.11),vec2(25.,2.7));
  float pin=pow(max(0.,dot(R,normalize(vec3(-.58,.76,-.20)))),370.);
  float glint=pow(max(0.,dot(R,normalize(vec3(.44,-.79,-.55)))),190.);
  col+=vec3(.74,.91,1.)*(soft*.21+flare*1.47+strip*.88+pin*4.4+glint*2.8)*smoothstep(.18,.48,rim);
  col+=light*(uPulse*.72+uHover*.43+vRipple*1.9)*rim+film*vRipple*.65;
  // The face is orthogonal to the ray through the centre. This keeps logos
  // round and text level even near the edges of the camera frustum.
  vec3 front=normalize(vV+vD*length(modelMatrix[0].xyz));
  vec3 right=normalize(cross(vec3(0.,1.,0.),front));
  vec2 d=vec2(dot(vD,right),dot(vD,cross(front,right)));
  float face=dot(d,d);
  // Darken only behind the lettering, retaining the same brand hue.
  float textShade=(1.-smoothstep(.18,.69,face))*(1.-smoothstep(.04,.32,d.y));
  col=mix(col,vec3(.002,.004,.009)+uTint*.115,textShade*.88);
  vec2 seal=d-vec2(.0,.393);
  float radius=length(seal);
  float badge=1.-smoothstep(.231,.248,radius);
  vec2 uv=seal/.46+.5;
  vec4 logo=texture2D(uLogo,uv);
  float mask=1.-smoothstep(.219,.23,radius);
  // Bright transparent marks (e.g. yellow and cyan) need a dark backing.
  float luminance=dot(uTint,vec3(.2126,.7152,.0722));
  vec3 backing=luminance>.44 ? vec3(.004,.013,.035) : mix(vec3(.91,.965,1.),uTint,.06);
  col=mix(col,mix(backing,logo.rgb,logo.a*uHasLogo*mask),badge);
  col+=mix(light,uTint,.44)*exp(-sq((radius-.25)*80.))*.8;
  col+=uTint*exp(-sq((radius-.27)*18.))*.125;
  vec2 textUV=(d+vec2(0.,.307))/vec2(1.64,.82)+.5;
  vec4 caption=texture2D(uCaption,textUV);
  col=mix(col,caption.rgb*1.28,caption.a*(1.-step(.5,max(abs(textUV.x-.5),abs(textUV.y-.5)))));
  col=mix(col,col*.11+vec3(.002,.005,.018),uDim);
  // Transmit the real water background, keeping type and logo opaque.
  float opacity=.72+.19*rim+.09*textShade;
  opacity=mix(opacity,1.,max(badge,caption.a));
  gl_FragColor=vec4(col,opacity);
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

// The surface and caustic floor use the same two moving wave fields.
const WATER = /* glsl */ `
float hash(vec2 p){
  vec3 q=fract(p.xyx*vec3(.1031,.103,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float noise(vec2 p){
  vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y);
}
float water(vec2 p,float t){
  p+=.71*vec2(cos(p.y*1.74+t)+.48*cos(p.x-t),sin(p.x*1.41-t)+.35*cos(3.*p.y+t));
  vec2 q=p+vec2(sin(p.y*1.6+t),cos(p.x*2.1+t*.85));
  float w=abs(sin(q.x+cos(q.y+t))+cos(q.y+sin(q.x-t*.71)));
  return .32*exp(-w*2.)+.68*exp(-w*17.);
}
`;

export const SKY_VERT = WATER + /* glsl */ `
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

export const SKY_FRAG = WATER + /* glsl */ `
uniform float uTime;
uniform vec2 uRes;
varying vec3 vWaterLight;
uniform vec3 uMood;
varying vec2 vUv;
void main(){
  float t=uTime*.33;
  vec2 p=vUv-.5;
  p.x*=uRes.x/max(uRes.y,1.);
  float z=1.04-vUv.y;
  float x=p.x-.12;
  vec3 blue=vec3(.014,.357,.89);
  vec3 aqua=vec3(.035,.9,1.);
  vec3 violet=vec3(.37,.069,.97);
  vec3 dark=vec3(.0015,.002,.017);
  float a=(x+.21)/(z+.57);
  float b=vWaterLight.x,g=vWaterLight.y;
  float thin=noise(vec2(a*129.+t*.35,t*.72));
  float beam=pow(.58*b+.28*g+.24*thin,3.);
  float shimmer=exp(-abs(a-.28)*3.6);
  float haze=vWaterLight.z;
  vec3 col=dark+mix(blue,aqua,b)*(.082+.97*beam)*exp(-z*4.5)*(.32+1.66*shimmer);
  col+=vec3(.39,.87,1.)*exp(-z*10.)*shimmer*(.48+beam);
  col+=mix(violet,uMood,.19)*(.016+.124*haze)*exp(-abs(p.x-.76)*2.4);
  if(z<.52){
    float surface=water(vec2(2.*x,1.)/(z+.054),t);
    col+=aqua*surface*.79*exp(-z*15.)*(.48+shimmer*1.31);
  }
  // The long folded light bands frame the market without putting a bright
  // horizon behind the labels. Fine lines are filtered at grazing angles.
  for(int j=0;j<2;j++){
    float i=float(j);
    float h=p.y+.212-.132*sin(3.7*p.x+t*.5+2.*i)-.081*cos(6.*p.x-t*.62+i);
    float stripe=h*(57.+29.*cos(3.*p.x+2.*h+t*.93))+2.*sin(6.*p.x+9.*h+t+i);
    float line=abs(fract(stripe)-.5);
    float ridge=1.-smoothstep(.01,.063+min(.3,fwidth(stripe)),line);
    float envelope=exp(-abs(h)*(12.+6.*cos(t+p.x*3.)));
    float peak=exp(-65.*abs(h-.034*sin(7.*p.x+t)));
    vec3 tint=mix(aqua,violet,.5+.49*sin(4.*p.x+t*.38+i*3.7));
    col+=tint*(envelope*(.035+.091*ridge)+.108*peak)*(.37+.63*abs(sin(3.*p.x-t*.55)));
  }
  col+=uMood*exp(-abs(p.y+.31)*8.)*.014;
  col+=.0016*(hash(gl_FragCoord.xy)-.5);
  gl_FragColor=vec4(col,1.);
  #include <colorspace_fragment>
}
`;

// Suspended motes and smaller, empty droplets rising past the larger ones.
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
    float pin=length(q+vec2(.46,.43));
    a=.49*exp(-23.*abs(r-.84))+.21*exp(-7.*abs(r-.69))+1.61*exp(-pin*9.);
  }
  gl_FragColor=vec4(vec3(.24,.69,1.)*a*vAlpha,1.);
}
`;

export const FLOOR_VERT = /* glsl */ `
varying vec2 vUv;
void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }
`;

export const FLOOR_FRAG = WATER + /* glsl */ `
uniform float uTime;
uniform vec3 uMood;
varying vec2 vUv;
void main(){
  vec2 p=vUv-.5;
  if(dot(p,p)>.25) discard;
  float fade=1.-smoothstep(.21,.5,length(p));
  float t=uTime*.32;
  float lace=water(p*28.,t)+water(p*47.,t*.65)*.37;
  float ring=sin(104.*length(p)-t*6.+2.*noise(p*22.));
  vec3 tint=mix(vec3(.03,.51,.97),uMood,.32);
  gl_FragColor=vec4(tint*(.026+.19*lace+.041*pow(.5+.5*ring,4.))*fade,1.);
}
`;
