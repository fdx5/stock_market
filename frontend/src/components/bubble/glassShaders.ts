// Rounded Blender cube in physical scene units. Keep a circular bevel even
// when the usable viewport becomes very tall or very wide.
export const GLASS_VERT = /* glsl */ `
uniform vec3 uHalf;
varying vec3 world, face;
void main(){
  float bevel=.052*min(uHalf.x,uHalf.y);
  vec3 corner=sign(position);
  world=corner*uHalf+(position-corner)*(bevel/.04);
  face=normal;
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}`;

const OPTICS = /* glsl */ `
uniform vec3 uHalf;
uniform vec2 uPixels,uPan,uCover;
uniform sampler2D uSpace;
uniform float uTime,uFocus;
varying vec3 world, face;
vec2 sky(vec2 uv){ return .5+(uv-.5)*uCover+uPan; }
float fresnel(float f){return .042+.958*pow(1.-clamp(f,0.,1.),5.);}
vec3 environment(vec3 ray){
  vec3 v=mat3(viewMatrix)*ray;
  vec3 env=texture2D(uSpace,.5+vec2(.63,.78)*v.xy+uPan).rgb;
  // Long reflected illuminants in the curved polish.
  float light=exp(-abs(.69*v.x+.53*v.y-.32)*57.)+.52*exp(-abs(v.y-.67)*87.);
  return env*1.34+light*vec3(.83,.95,1.);
}
float edgeDistance(){
  vec3 b=uHalf-abs(world);
  return max(0.,max(min(b.x,b.y),min(max(b.x,b.y),b.z)))/min(uHalf.x,uHalf.y);
}
`;

export const INTERIOR_FRAG = OPTICS + /* glsl */ `
uniform highp sampler3D uFog;
uniform vec4 uCenters[20],uCurrents[20];
uniform vec3 uColors[20];

vec3 clouds(vec3 dir,float travel,vec4 wake){
  vec3 sum=vec3(0.);
  float trans=1.;
  float t=uTime*.134;
  vec3 stepRay=dir*travel/12.;
  vec3 p=(world-dir*travel+.5*stepRay)/uHalf;
  // Counterflowing plumes. Curl their centrelines in world space before
  // sampling the advected density, so wisps keep moving with a fixed camera.
  float a1=sin(t*3.1), a2=cos(t*4.7);
  for(int i=0;i<12;i++){
    vec3 q=p*vec3(.46,.69,.49);
    q.x+=.095*sin(4.*p.y+2.*p.z+t*3.4);
    q.y+=.13*cos(2.7*p.x-3.2*p.z-t*3.8);
    vec2 flow=texture(uFog,q*.67+vec3(.63*t,-.86*t,t*.47)).rg-.5;
    float separation=abs(wake.w-float(i)/12.);
    q+=wake.xyz*exp(-separation*6.);
    q.xy+=flow*.34;
    vec2 a=texture(uFog,q+vec3(t,-t*.48,.31*t)).rg;
    vec2 b=texture(uFog,q*1.91+vec3(-.37*t,t*.81,-.62*t)).rg;
    float crest=.36*sin(2.9*p.x+1.72*p.z-4.6*t)+.18*a1;
    float trough=.31*cos(3.1*p.z-2.2*p.x+5.4*t)+.15*a2;
    float hot=p.y-.27-crest-.57*flow.x+.16*(b.r-.5);
    float cold=p.y+.26-trough-.64*flow.y-.18*(a.g-.5);
    float ember=.68*a.r+.32*b.g;
    float ice=.65*a.g+.35*b.r;
    float rose=smoothstep(.34,.84,ember)*exp(-4.7*abs(hot));
    float blue=smoothstep(.33,.83,ice)*exp(-4.9*abs(cold));
    float violet=smoothstep(.48,.82,b.r)*exp(-2.8*abs(.5*(hot+cold)));
    float amber=smoothstep(.46,.88,b.g)*exp(-3.2*abs(hot)-abs(p.x+.68+a2*.3));
    float mint=smoothstep(.47,.86,a.g)*exp(-3.*abs(cold)-abs(p.x-.49-a1*.35));
    float density=violet+blue+amber+rose+mint;
    vec3 dye=violet*vec3(.49,.07,1.)+blue*vec3(.008,.54,1.)+amber*vec3(1.,.54,.057);
    dye+=rose*vec3(1.,.034,.27)+mint*vec3(.02,1.,.64);
    vec3 silk=rose*vec3(1.,.56,.22)*exp(-19.*abs(hot+.26*flow.y))
             +blue*vec3(.14,.87,1.)*exp(-17.*abs(cold-.23*flow.x));
    sum+=trans*(dye*(.146+.285*density)+.52*silk);
    trans*=1.-min(.68,.21*density);
    p+=stepRay/uHalf;
  }
  return sum*min(1.,travel/uHalf.z);
}

void main(){
  vec3 I=normalize(world-cameraPosition), N=-normalize(face);
  float cosine=max(0.,dot(-I,N));
  vec3 R=reflect(I,N),T=refract(I,N,1./1.52);
  vec2 uv=gl_FragCoord.xy/uPixels;
  vec2 delta=(mat3(viewMatrix)*(T-I)).xy;
  float e=edgeDistance();
  float side=1.-smoothstep(.38,.82,cosine);
  vec3 bg=texture2D(uSpace,sky(uv+delta*(.055+.14*side))).rgb;
  vec3 col=bg*vec3(.42,.5,.64)+vec3(.002,.01,.034);
  vec3 reflection=environment(R);
  // Intersect reflected rays with the live spheres on the grazing walls.
  vec4 wake=vec4(0.);
  float strength=0.;
  vec3 scatter=vec3(0.);
  for(int j=0;j<20;j++){
      vec3 to=uCenters[j].xyz-world;
      float r=uCenters[j].w, z=dot(to,R);
      if(r<=.0)continue;
      // Transport the gas behind a passing drop. Use the closest wake
      // along this ray, fading it in depth through the participating medium.
      vec4 current=uCurrents[j];
      vec3 trail=to-.36*r*current.xyz;
      vec3 perp=(trail-I*dot(trail,I))/r;
      float weight=max(.0,1.-dot(perp,perp)*.174);
      weight*=weight;
      wake.xyz+=weight*(.115*cross(I,perp)-.074*current.xyz+.19*current.w*perp);
      wake.w+=weight*dot(-trail,I);
      strength+=weight;
      scatter+=weight*uColors[j]*(.035+.37*current.w);
      if(side<.01) continue;
      vec3 off=to-R*z;
      float h=dot(off,off)/max(r*r,.01);
      if(z>0. && h<1.22){
        float bell=exp(-abs(h-.79)*7.);
        vec3 local=mat3(viewMatrix)*off/r;
        float shine=exp(-24.*dot(local.xy-vec2(.31,-.53),local.xy-vec2(.31,-.53)));
        vec3 echo=(.24+.48*bell)*uColors[j]+vec3(.62,.8,1.)*shine;
        reflection=mix(reflection,echo,.68*(1.-smoothstep(.85,1.21,h)));
      }
  }
  col=mix(col,reflection, .07+.29*side+.26*fresnel(cosine));
  vec3 ray=mix(I,vec3(.00001),lessThan(abs(I),vec3(.00001)));
  vec3 span=(-sign(ray)*uHalf-cameraPosition)/ray;
  float travel=length(world-cameraPosition)-max(0.,max(max(span.x,span.y),span.z));
  wake.w=1.-wake.w/max(.001,strength*travel);
  wake.xyz/=max(1.,strength);
  vec3 vapor=clouds(I,max(0.,travel),wake);
  col+=vapor*.93/(1.+.34*vapor)+scatter;
  col*=1.-.46*uFocus;
  col*=1.-.22*side;
  vec3 tint=mix(vec3(.79,.49,1.),vec3(.32,.93,1.),.5+.5*sin(world.x*.006+world.y*.003));
  float gleam=.34+.66*pow(.5+.5*sin(world.y*.019-world.x*.01+world.z*.007),3.);
  col+=tint*(.17*exp(-e*14.)+gleam*(.63*exp(-e*156.)+.36*exp(-abs(e-.046)*450.)));
  gl_FragColor=vec4(col,1.);
}`;

export const PANE_FRAG = OPTICS + /* glsl */ `
uniform sampler2D uFrame;
uniform vec4 uCenters[20];
void main(){
  vec3 I=normalize(world-cameraPosition),N=normalize(face);
  float f=clamp(dot(-I,N),0.,1.);
  float e=edgeDistance();
  float bevel=1.-smoothstep(.0,.055,e);
  // Air -> crown glass. A parallel pane returns the ray to its incident
  // direction with a lateral offset. At a bevel the second normal differs.
  vec3 T=refract(I,N,1./1.52);
  vec3 major=step(vec3(.706),abs(N))*sign(N);
  vec3 outRay=refract(T,normalize(major+N*.0001),1.52);
  float tir=1.-step(.01,dot(outRay,outRay));
  vec3 bend=(T/max(.1,-dot(T,N))-I/max(.2,f))*.009;
  bend+=bevel*mix(outRay-I,reflect(T,N),tir)*.14;
  vec2 uv=gl_FragCoord.xy/uPixels;
  vec2 d=(mat3(viewMatrix)*bend).xy*vec2(uPixels.y/uPixels.x,1.);
  // Preserve the quote glyphs at native sampling on the planar pane.
  if(e>.055) d=floor(d*uPixels+.5)/uPixels;
  vec2 split=d*(.019+.062*bevel);
  vec3 col=texture2D(uFrame,uv+d).rgb;
  if(bevel>.001){
    col.r=texture2D(uFrame,uv+d-split).r;
    col.b=texture2D(uFrame,uv+d+split).b;
  }
  vec3 light=environment(reflect(I,N));
  float sheen=fresnel(f);
  col=mix(col*vec3(.992,.998,1.),light,min(.94,sheen+.44*bevel+.34*tir));
  // Two interfaces of the polished lip. The inner highlight slides
  // relative to the outer one with the optical path through the pane.
  float path=.036/max(.38,-dot(N,T));
  float cut=exp(-abs(e-path)*340.);
  float inner=exp(-abs(e-path*1.81)*480.);
  vec3 pearl=mix(vec3(.34,.83,1.),vec3(1.,.67,.42),.5+.5*sin(16.*f+e*92.));
  col*=1.-.27*exp(-abs(e-path*1.36)*100.);
  col+=pearl*(cut*.46+inner*.27)*(.45+.55*light);
  float glint=pow(.5+.5*sin(world.x*.009-world.y*.007+world.z*.013+.47*uTime),4.);
  vec3 tint=mix(vec3(.35,.76,1.),vec3(1.,.76,.63),glint);
  float facet=pow(max(0.,1.-abs(e-.018)*87.),3.);
  float flash=pow(.5+.5*sin(.008*world.x+.012*world.y-.77*uTime),12.);
  col+=tint*facet*(.35+1.6*flash);
  col+=tint*(.044*exp(-e*15.)+(.67+glint)*(.93*exp(-e*213.)+.42*exp(-abs(e-.042)*479.)));
  // Suppress distracting prismatic splits where a moving caption
  // crosses a foreground edge. Keep the outer silhouette intact.
  if(e<.104 || f<.65){
    float mask=0.;
    for(int i=0;i<20;i++){
      vec3 to=uCenters[i].xyz-world;
      float dist=length(to-I*dot(to,I))/max(1.,uCenters[i].w);
      mask=max(mask,1.-smoothstep(.78,1.08,dist));
    }
    col=mix(col,texture2D(uFrame,uv).rgb,.985*mask);
  }
  col=mix(col,texture2D(uFrame,uv).rgb,uFocus);
  gl_FragColor=vec4(col,1.);
}`;
