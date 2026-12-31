// Rounded Blender cube in physical scene units. Keep a circular bevel even
// when the usable viewport becomes very tall or very wide.
export const GLASS_VERT = /* glsl */ `
uniform vec3 uHalf;
varying vec3 world, face;
void main(){
  float bevel=.019*min(uHalf.x,uHalf.y);
  vec3 corner=sign(position);
  world=corner*uHalf+(position-corner)*(bevel/.04);
  face=normal;
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}`;

// A pair of fixed overhead panels. Reflect the same lights from the glass
// and each moving lens, with a footprint wide enough for subpixel glints.
export const STUDIO_LIGHTS = /* glsl */ `
const vec3 keyCenter=vec3(-1.5,2.25,-.2);
vec3 studioLights(vec3 origin, vec3 ray, float roughness){
  vec2 hit=origin.xz+ray.xz*((keyCenter.y-origin.y)/max(.08,ray.y));
  vec2 blur=clamp(.55*fwidth(hit)+roughness,.02,.55);
  vec2 q=hit-keyCenter.xz;
  vec2 key=1.-smoothstep(vec2(.44,1.62)-blur,vec2(.44,1.62)+blur,abs(q));
  vec2 strip=1.-smoothstep(vec2(.12,1.67)-blur,vec2(.12,1.67)+blur,abs(hit-vec2(2.08,.48)));
  float seam=smoothstep(.035,.035+blur.y,abs(q.y));
  float diffuser=exp(-2.8*q.x*q.x-.72*q.y*q.y);
  return smoothstep(.08,.35,ray.y)*(vec3(.80,.92,1.)*key.x*key.y*(.12+.88*seam)*diffuser
    +vec3(1.,.87,.72)*strip.x*strip.y*.47);
}
`;

const OPTICS = STUDIO_LIGHTS + /* glsl */ `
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
  return env*1.12+studioLights(world/uHalf.y,ray,.05)*1.28;
}
float edgeDistance(){
  vec3 b=uHalf-abs(world);
  return max(0.,max(min(b.x,b.y),min(max(b.x,b.y),b.z)))/min(uHalf.x,uHalf.y);
}
`;

export const INTERIOR_FRAG = OPTICS + /* glsl */ `
uniform float uSmokeTime;
uniform highp sampler3D uFog;
uniform vec4 uCenters[20],uCurrents[20];
uniform vec4 uTrails[20];
uniform vec3 uColors[20];

vec3 clouds(vec3 dir,float travel,vec4 wake){
  vec3 sum=vec3(0.);
  float trans=1.;
  float t=uSmokeTime*.134;
  vec3 stepRay=dir*travel/12.;
  vec3 p=(world-dir*travel+.5*stepRay)/uHalf;
  vec3 stride=stepRay/uHalf;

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
    // Quiet indigo air between the brighter transported plumes.
    float mist=smoothstep(.43,.88,.53*a.r+.31*b.g+.16*a.g);
    float ribbon=exp(-2.6*abs(p.y+.38*flow.x+.25*sin(3.2*p.z+t*2.)));
    float density=mist*(.26+.74*ribbon);
    sum+=trans*density*mix(vec3(.016,.033,.069),vec3(.019,.067,.095),a.g);
    trans*=1.-.22*density;
    p+=stride;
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
  vec3 bg=texture2D(uSpace,sky(uv+delta*(.017+.077*side))).rgb;
  vec3 dim=mix(vec3(dot(bg,vec3(.21,.72,.07))),bg,.39);
  vec3 col=dim*vec3(.18,.236,.31)+vec3(.004,.013,.039);
  vec3 reflection=environment(R)*.55;
  // Intersect reflected rays with the live spheres on the grazing walls.
  vec4 wake=vec4(0.);
  float strength=0.;
  vec3 scatter=vec3(0.);
  vec3 caustics=vec3(0.);
  float shadow=0.;
  vec3 keyDir=normalize(keyCenter-world/uHalf.y);
  float incoming=max(0.,dot(N,keyDir));
  vec3 lightAxis=normalize(cross(keyDir,vec3(0.,0.,1.)));
  float nearest=1.e6;
  for(int j=0;j<20;j++){
      vec3 to=uCenters[j].xyz-world;
      float r=uCenters[j].w, z=dot(to,R);
      if(r<=.0)continue;
      // Transport the gas behind a passing drop. Use the closest wake
      // along this ray, fading it in depth through the participating medium.
      vec3 trail=uTrails[j].xyz-world;
      float invR=uTrails[j].w;
      float depth=dot(trail,I);
      vec3 perp=(trail-I*depth)*invR;
      float weight=1.-dot(perp,perp)*.174;
      if(weight>0.){
        vec4 current=uCurrents[j];
        weight*=weight;
        wake.xyz+=weight*(.115*cross(I,perp)-.074*current.xyz+.19*current.w*perp);
        wake.w-=weight*depth;
        strength+=weight;
        scatter+=weight*uColors[j]*(.014+.14*current.w);
      }
      // Contact darkens the glass directly under the drop. The transmitted
      // key light concentrates into a smaller pool a little farther away.
      float clearance=max(0.,dot(to,N)*invR-1.);
      float distance2=dot(to,to)*invR*invR;
      if(distance2<2.4){
        float nearWall=1.-smoothstep(0.,1.35,clearance);
        shadow+=nearWall*.86*(1.-smoothstep(1.,2.4,distance2));
      }
      float along=dot(to,keyDir)*invR;
      // At 6 radii and along < 5, lateral² > 11. Both smoothsteps
      // saturate and even the broadest caustic is below exp(-22).
      if(distance2<36. && incoming>0. && along>0. && along<5.){
        vec3 lateral=to*invR-along*keyDir;
        float radial=dot(lateral,lateral);
        float falloff=incoming*(1.-smoothstep(1.,5.,along));
        shadow+=falloff*(1.-smoothstep(.18,1.+.42*along,radial));
        float focus=1./(1.+2.*(along-1.55)*(along-1.55));
        float x=dot(lateral,lightAxis);
        float ellipse=radial+1.65*x*x;
        float pool=exp(-ellipse*(2.+9.*focus));
        float band=(ellipse-.68+.49*focus)/(.09+.09*along);
        caustics+=falloff*(uColors[j]*(.72*pool+.41*exp(-band*band))
          +vec3(.84,.96,1.)*focus*pool*pool*.75);
      }
      if(z<=0. || z>=nearest) continue;
      vec3 off=to-R*z;
      float h=dot(off,off)/max(r*r,.01);
      if(h>=1.52)continue;
      // The reflection of a touching sphere is sharp. Distant reflections
      // scatter across the polished plane and lose their crisp outline.
      float blur=.06+.46*smoothstep(.0,5.,clearance);
      if(h<1.+blur){
        nearest=z;
        float bell=exp(-abs(h-.74)/(.11+.52*blur));
        vec3 local=mat3(viewMatrix)*off/r;
        vec2 highlight=local.xy-vec2(.31,-.53);
        float shine=exp(-dot(highlight,highlight)/(.023+.11*blur));
        vec3 echo=(.36+.73*bell)*uColors[j]+vec3(.74,.9,1.)*shine;
        reflection=mix(reflection,echo,(.82-.45*blur)*(1.-smoothstep(1.-blur,1.+blur,h)));
      }
  }
  col=mix(col,reflection, .065+.21*side+.24*fresnel(cosine));
  vec3 ray=mix(I,vec3(.00001),lessThan(abs(I),vec3(.00001)));
  vec3 span=(-sign(ray)*uHalf-cameraPosition)/ray;
  float travel=length(world-cameraPosition)-max(0.,max(max(span.x,span.y),span.z));
  wake.w=1.-wake.w/max(.001,strength*travel);
  wake.xyz/=max(1.,strength);
  vec3 vapor=clouds(I,max(0.,travel),wake);
  col=col/(1.+.84*shadow)+.46*caustics/(1.+.52*caustics);
  col+=vapor*.93/(1.+.34*vapor)+scatter;
  col*=1.-.46*uFocus;
  col*=1.-.14*side;
  vec3 tint=mix(vec3(.79,.49,1.),vec3(.32,.93,1.),.5+.5*sin(world.x*.006+world.y*.003));
  float gleam=.34+.66*pow(.5+.5*sin(world.y*.019-world.x*.01+world.z*.007),3.);
  col+=tint*(.17*exp(-e*14.)+gleam*(.63*exp(-e*156.)+.36*exp(-abs(e-.018)*695.)));
  gl_FragColor=vec4(col,1.);
}`;

export const PANE_FRAG = OPTICS + /* glsl */ `
uniform sampler2D uFrame;
uniform vec4 uCenters[20];
void main(){
  vec3 I=normalize(world-cameraPosition),N=normalize(face);
  float f=clamp(dot(-I,N),0.,1.);
  float e=edgeDistance();
  float bevel=1.-smoothstep(.0,.020,e);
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
  if(e>.02) d=floor(d*uPixels+.5)/uPixels;
  vec2 split=d*(.019+.062*bevel);
  vec3 col=texture2D(uFrame,uv+d).rgb;
  if(bevel>.001){
    col.r=texture2D(uFrame,uv+d-split).r;
    col.b=texture2D(uFrame,uv+d+split).b;
  }
  vec3 reflected=reflect(I,N);
  vec3 light=environment(reflected);
  // A broad softbox reflected at grazing incidence gives the polished
  // plane a sliding highlight without brightening the face-on quotes.
  float rake=dot(reflected,normalize(vec3(.84,.44,-.21)));
  light+=vec3(.47,.69,.86)*exp(-abs(rake-.29)*21.)*(.24+.76*bevel);
  float sheen=fresnel(f);
  // Extra travel through the thick rolled edge absorbs more red light.
  vec3 transmission=exp(-vec3(.009,.003,.001)*(1.+13.*bevel)/max(.38,-dot(N,T)));
  col=mix(col*transmission,light,min(.94,sheen+.44*bevel+.34*tir));
  // Two interfaces of the polished lip. The inner highlight slides
  // relative to the outer one with the optical path through the pane.
  float path=.014/max(.38,-dot(N,T));
  float cut=exp(-abs(e-path)*630.);
  float inner=exp(-abs(e-path*1.81)*820.);
  vec3 pearl=mix(vec3(.34,.83,1.),vec3(1.,.67,.42),.5+.5*sin(16.*f+e*92.));
  col*=1.-.27*exp(-abs(e-path*1.36)*100.);
  col+=pearl*(cut*.31+inner*.12)*(.45+.55*light);
  float glint=pow(.5+.5*sin(world.x*.009-world.y*.007+world.z*.013+.47*uTime),4.);
  vec3 tint=mix(vec3(.35,.76,1.),vec3(1.,.76,.63),glint);
  float facet=pow(max(0.,1.-abs(e-.008)*172.),3.);
  float flash=pow(.5+.5*sin(.008*world.x+.012*world.y-.77*uTime),12.);
  col+=tint*facet*(.19+1.26*flash);
  col+=tint*(.044*exp(-e*15.)+(.39+.6*glint)*(.93*exp(-e*213.)+.42*exp(-abs(e-.017)*740.)));
  // Suppress distracting prismatic splits where a moving caption
  // crosses a foreground edge. Keep the outer silhouette intact.
  if(e<.055 || f<.65){
    float mask=0.;
    for(int i=0;i<20;i++){
      vec3 to=uCenters[i].xyz-world;
      float dist=length(to-I*dot(to,I))/max(1.,uCenters[i].w);
      mask=max(mask,1.-smoothstep(.78,1.08,dist));
    }
    col=mix(col,texture2D(uFrame,uv).rgb,.985*mask);
  }
  if(uFocus>0.) col=mix(col,texture2D(uFrame,uv).rgb,uFocus);
  gl_FragColor=vec4(col,1.);
}`;
