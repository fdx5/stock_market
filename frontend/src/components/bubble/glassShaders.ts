// Rounded Blender cube in physical scene units. Keep a circular bevel even
// when the usable viewport becomes very tall or very wide.
export const GLASS_VERT = /* glsl */ `
uniform vec3 uHalf;
varying vec3 world, face;
void main(){
  float bevel=.043*min(uHalf.x,uHalf.y);
  vec3 corner=sign(position);
  world=corner*uHalf+(position-corner)*(bevel/.04);
  face=normal;
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}`;

const OPTICS = /* glsl */ `
uniform vec3 uHalf;
uniform vec2 uPixels,uPan,uCover;
uniform sampler2D uSpace;
uniform float uTime;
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
  float t=uTime*.051;
  vec3 stepRay=dir*travel/12.;
  vec3 p=(world-dir*travel+.5*stepRay)/uHalf;
  // Intersect three independently advected dye plumes in the same volume.
  for(int i=0;i<12;i++){
    vec3 q=p*vec3(.55,.68,.47);
    vec2 flow=texture(uFog,q*.61+vec3(.4*t,-.69*t,t*.3)).rg-.5;
    float separation=abs(wake.w-float(i)/12.);
    q+=wake.xyz*exp(-separation*6.);
    q.xy+=flow*.34;
    vec2 a=texture(uFog,q+vec3(t,-t*.48,.31*t)).rg;
    vec2 b=texture(uFog,q*1.91+vec3(-.37*t,t*.81,-.62*t)).rg;
    float curl=p.y-.32*p.x+flow.x+.24*sin(3.*p.x+p.z+t*3.);
    float violet=smoothstep(.47,.85,.68*a.r+.32*b.g)*exp(-2.*abs(curl-.14));
    float blue=smoothstep(.44,.84,.65*a.g+.35*b.r)*exp(-2.3*abs(curl+.46-flow.y));
    float amber=smoothstep(.54,.9,.65*b.g+.35*a.r)*exp(-2.3*abs(p.x+.66+flow.y)-abs(curl-.32));
    float rose=smoothstep(.51,.84,.73*b.r+.27*a.r)*exp(-2.*abs(curl-.51+flow.y));
    float mint=smoothstep(.6,.94,.7*b.g+.3*a.g)*exp(-2.*abs(curl+.37)-abs(p.x-.52));
    float density=violet+blue+amber+rose+mint;
    vec3 dye=violet*vec3(.56,.13,1.)+blue*vec3(.02,.72,1.)+amber*vec3(1.,.43,.13);
    dye+=rose*vec3(1.,.064,.36)+mint*vec3(.06,1.,.51);
    sum+=trans*dye*(.096+.24*density);
    trans*=1.-min(.6,.12*density);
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
  vec3 col=bg*vec3(.66,.74,.87)+vec3(.002,.01,.034);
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
      wake.xyz+=weight*(.068*cross(I,perp)-.046*current.xyz+.12*current.w*perp);
      wake.w+=weight*dot(-trail,I);
      strength+=weight;
      scatter+=weight*uColors[j]*(.035+.37*current.w);
      if(side<.01) continue;
      vec3 off=to-R*z;
      float h=dot(off,off)/max(r*r,.01);
      if(z>0. && h<1.22){
        reflection+=uColors[j]*(.12+.56*exp(-abs(h-.79)*9.))*(1.-smoothstep(.86,1.22,h));
      }
  }
  col=mix(col,reflection, .07+.29*side+.26*fresnel(cosine));
  vec3 ray=mix(I,vec3(.00001),lessThan(abs(I),vec3(.00001)));
  vec3 span=(-sign(ray)*uHalf-cameraPosition)/ray;
  float travel=length(world-cameraPosition)-max(0.,max(max(span.x,span.y),span.z));
  wake.w=1.-wake.w/max(.001,strength*travel);
  wake.xyz/=max(1.,strength);
  col+=clouds(I,max(0.,travel),wake)*.82+scatter;
  col*=1.-.22*side;
  vec3 tint=mix(vec3(.79,.49,1.),vec3(.32,.93,1.),.5+.5*sin(world.x*.006+world.y*.003));
  float gleam=.34+.66*pow(.5+.5*sin(world.y*.019-world.x*.01+world.z*.007),3.);
  col+=tint*(.17*exp(-e*14.)+gleam*(.63*exp(-e*156.)+.36*exp(-abs(e-.046)*450.)));
  gl_FragColor=vec4(col,1.);
}`;

export const PANE_FRAG = OPTICS + /* glsl */ `
uniform sampler2D uFrame;
void main(){
  vec3 I=normalize(world-cameraPosition),N=normalize(face);
  float f=clamp(dot(-I,N),0.,1.);
  float e=edgeDistance();
  float bevel=1.-smoothstep(.0,.044,e);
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
  if(e>.044) d=floor(d*uPixels+.5)/uPixels;
  vec2 split=d*(.016+.046*bevel);
  vec3 col=texture2D(uFrame,uv+d).rgb;
  if(bevel>.001){
    col.r=texture2D(uFrame,uv+d-split).r;
    col.b=texture2D(uFrame,uv+d+split).b;
  }
  vec3 light=environment(reflect(I,N));
  float sheen=fresnel(f);
  col=mix(col*vec3(.992,.998,1.),light,min(.94,sheen+.44*bevel+.34*tir));
  float glint=pow(.5+.5*sin(world.x*.009-world.y*.007+world.z*.013+.47*uTime),4.);
  vec3 tint=mix(vec3(.35,.76,1.),vec3(1.,.76,.63),glint);
  float facet=pow(max(0.,1.-abs(e-.018)*87.),3.);
  float flash=pow(.5+.5*sin(.008*world.x+.012*world.y-.77*uTime),12.);
  col+=tint*facet*(.35+1.6*flash);
  col+=tint*(.044*exp(-e*15.)+(.67+glint)*(.93*exp(-e*213.)+.42*exp(-abs(e-.042)*479.)));
  gl_FragColor=vec4(col,1.);
}`;
