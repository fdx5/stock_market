import { STUDIO_LIGHTS } from "./glassShaders";

// A deforming droplet. The two transverse axes compensate for compression
// along the impact normal. Lighting follows the displaced surface, while the
// quote remains on a stable plane inside it.
export const SPHERE_VERT = /* glsl */ `
uniform float uTime, uSeed, uHitAge, uWobble, uHover;
uniform vec3 uImpact, uFlow, uPull, uHalf;
uniform mat3 uStrain;
uniform vec4 uPads[3], uFinish;
varying vec3 vN, vV, vD;
varying float vRipple;
vec3 shape(vec3 n){
  float f=dot(n,uImpact);
  vec3 p=n+uStrain*n;
  float speed=length(uFlow);
  vec3 axis=uFlow/max(.001,speed);
  float stream=dot(n,axis);
  float k=min(speed*.021,.085);
  p+=k*(1.5*axis*stream-.5*n);
  float tip=dot(n,uPull)/max(.001,length(uPull));
  p+=uPull*(smoothstep(-.16,1.,tip)-.21);
  p-=n*length(uPull)*.22*(1.-tip*tip);
  // Travelling capillary wave and a slight trailing taper.
  float a=2.8*uTime+uSeed*8.;
  float phase=1.-f-3.25*uHitAge;
  float landing=smoothstep(.0,.086,uHitAge)*uWobble;
  float wave=sin(6.6*phase)*.049*exp(-2.1*abs(phase))*landing;
  // The far hemisphere trails the contact point, then snaps forward.
  float surge=.052*sin(13.6*uHitAge-1.64*(1.-f))*landing;
  p+=surge*(.5*n-1.5*f*uImpact);
  float taper=-.57*k*stream*stream*stream;
  float lobe=dot(n,vec3(cos(uFinish.y),sin(uFinish.y),.43));
  float swell=(.021-.014*uFinish.z)*sin(3.7*lobe+2.5*n.z+a*.61)
    +.009*cos(3.4*uFinish.w*n.z-3.3*n.x+a*.43);
  p+=n*(wave+taper+swell);
  p*=1.+uHover*.032;
  // Flatten just the wetted cap. A smooth minimum gives it a rounded
  // shoulder and pushes displaced liquid out around the contact patch.
  for(int i=0;i<3;i++){
    vec4 pad=uPads[i];
    if(pad.w<=0.) continue;
    float h=dot(p,pad.xyz);
    float spread=smoothstep(0.,.04,pad.w);
    // Keep the facing skin attached to the contact plane during
    // compression. Blend back into free oscillation on separation.
    float cap=smoothstep(.64,.997,dot(n,pad.xyz))*spread;
    p+=pad.xyz*(1.-pad.w-h)*cap;
    h=dot(p,pad.xyz);
    float bulge=pad.w*.44*smoothstep(-.4,.42,h);
    p+=(p-h*pad.xyz)*bulge;
    float gap=1.-pad.w-h;
    float shoulder=.14+.36*pad.w;
    float k=max(0.,shoulder-abs(gap));
    p-=pad.xyz*(max(-gap,0.)+.25*k*k/shoulder)*spread;
  }
  // Clip residual oscillations to the six planes, even during a hard drag.
  float radius=length(modelMatrix[0].xyz);
  vec3 center=modelMatrix[3].xyz;
  vec3 gap=(uHalf-sign(p)*center)/radius-abs(p);
  p-=sign(p)*(max(-gap,0.)+pow(max(vec3(.0),.07-abs(gap)),vec3(2.))/.28);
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
  vRipple=smoothstep(.0,.076,uHitAge)*uWobble*exp(-4.*abs(1.-dot(n,uImpact)-uHitAge*2.8));
  gl_Position=projectionMatrix*mv;
}
`;

export const SPHERE_FRAG = STUDIO_LIGHTS + /* glsl */ `
uniform highp sampler3D uFog;
uniform vec3 uHalf;
uniform sampler2D uLogo,uCaption,uSurface,uSpace,uFrame;
uniform vec2 uPan;
uniform vec4 uNeighbor[3], uFinish;
uniform vec3 uNeighborColor[3];
uniform float uSurfaceMix,uSmokeTime;
uniform float uGhost,uHasLogo,uGlowAmt,uTime,uSeed,uHover,uPulse,uDim;
uniform vec3 uTint,uLogoTint,uGlow;
uniform mat4 modelMatrix,projectionMatrix;
varying vec3 vN,vV,vD;
varying float vRipple;
float sq(float x){return x*x;}
float spot(vec2 q,vec2 stretch){
  vec2 p=q*stretch;
  return exp(-dot(p,p));
}
float wallDistance(vec3 origin,vec3 dir){
  vec3 span=(uHalf-sign(dir)*origin)/max(abs(dir),vec3(.0001));
  return max(0.,min(span.x,min(span.y,span.z)));
}

// Follow the refracted ray through the first 0.6 radii of gel. Each grid
// cell contains at most one sphere, entirely inside it. Only visit cells
// crossed by the ray, in order, so a close pocket occludes a deeper one.
vec3 airPockets(vec3 col,vec3 origin,vec3 dir,vec3 light,float pixel,float amount,float eta){
  if(amount<.01 || pixel>.055) return col;
  float density=uFinish.x==2. ? .94 : (uFinish.x==0. ? .38 : .62);
  const float cells=4.8;
  vec3 drift=vec3(.08*sin(.42*uTime+uSeed),-.14*uTime,.06*cos(.51*uTime+uSeed));
  vec3 start=origin*cells+drift+uSeed*vec3(1.31,3.67,2.23);
  vec3 cell=floor(start);
  vec3 stride=1./max(abs(dir),vec3(.00001));
  vec3 next=mix(fract(start),1.-fract(start),step(vec3(0.),dir))*stride;
  for(int i=0;i<8;i++){
    vec4 h=fract(cell.xyzx*vec4(.1031,.1030,.0973,.1099));
    h+=dot(h,h.wzxy+33.33);
    vec4 rnd=fract((h.xxyz+h.yzzw)*h.zywx);
    float radius=.035+.14*sq(rnd.w)*rnd.w;
    vec3 centre=cell+.21+.58*rnd.xyz-start;
    float along=dot(centre,dir);
    vec3 offset=along*dir-centre;
    float aa=clamp(pixel*cells*.52,.001,.035);
    if(dot(offset,offset)<sq(radius+aa) && fract(h.w*17.3)<density && along>.16 && along<.6*cells){
      float dist=length(offset);
      float size=radius/(cells*max(pixel,.0001));
      float depth=smoothstep(.16,.53,along)*(1.-smoothstep(.34,.6,along/cells));
      float coverage=1.-smoothstep(radius-aa,radius+aa,dist);
      float weight=amount*depth*coverage*smoothstep(.54,1.65,size);
      // The glass-to-air boundary reflects beyond the critical angle.
      float sine=min(1.,dist/radius);
      vec3 normal=offset/radius-dir*sqrt(max(0.,1.-sine*sine));
      float edge=smoothstep(eta-.11,eta+.08,sine);
      float glint=pow(clamp(dot(reflect(dir,normal),light),0.,1.),16.);
      float crescent=max(0.,-dot(normal,light))*edge;
      vec3 gas=col*(.68-.59*edge)+vec3(.76,.92,1.)*(.045+.34*crescent+3.2*glint);
      col=mix(col,gas,weight);
      if(weight>.01) break;
    }
    float boundary=min(next.x,min(next.y,next.z));
    if(boundary>.6*cells) break;
    vec3 crossed=step(next,vec3(boundary));
    next+=crossed*stride;
    cell+=crossed*sign(dir);
  }
  return col;
}
void main(){
  // View-local tangent frame keeps the quote facing the observer as the
  // camera orbits. The refraction and the reflected light use the deformed skin.
  vec3 front=normalize(vV+vD*length(modelMatrix[0].xyz));
  vec3 right=normalize(cross(vec3(0.,1.,0.),front));
  vec2 d=vec2(dot(vD,right),dot(vD,cross(front,right)));
  vec3 N=normalize(vN), V=normalize(vV);
  // Stable optical structure in object space. Only the quote is camera-locked.
  float kind=uFinish.x, gloss=uFinish.z, grain=uFinish.w;
  float turn=uFinish.y+.083*sin(uTime*.52+uSeed);
  mat2 orient=mat2(cos(turn),-sin(turn),sin(turn),cos(turn));
  vec3 local=transpose(mat3(viewMatrix))*vD;
  local.xy=orient*local.xy;
  if(kind>3.5){
    // Cut ice. Round the boundaries of the facets at a pixel's footprint.
    vec3 axis=transpose(mat3(viewMatrix))*N;
    vec3 plane=axis*(3.3*grain);
    vec3 width=clamp(fwidth(plane),.09,.49);
    vec3 cut=floor(plane)+smoothstep(.5-width,.5+width,fract(plane));
    N=normalize(mix(N,mat3(viewMatrix)*normalize(cut),.42));
  }
  vec3 R=reflect(-V,N);
  float eta=.756-.109*gloss;
  vec3 T=refract(-V,N,eta);
  float f=clamp(dot(N,V),0.,1.);
  float rim=1.-f;
  float a=atan(d.y,d.x+.0001);
  float t=uTime*.39+uSeed;
  float hit=uHover+.7*uPulse+vRipple;
  float r=length(d);
  vec3 ink=uGlow*uGlow;
  vec3 brand=uTint/max(.17,max(max(uTint.r,uTint.b),uTint.g));
  // Keep the body distinct from the quote-coloured rim.
  vec3 glass=mix(brand,ink,.065);
  vec3 film=.54+.46*cos(vec3(.4,2.5,4.6)+8.4*f+1.6*sin(3.*a+t));
  vec3 polar=mix(vec3(.15,.9,1.),vec3(.64,.34,1.),.5+.5*cos(a*2.-t));
  // Light passing through the back shell is attenuated through the thick
  // centre. The inner sheet has a separate, spectrally split edge.
  vec3 col=vec3(.0014,.005,.016)+glass*(.024+.13*rim+.16*rim*rim);
  // Two distinct depths inside the gel. Refraction and view parallax move
  // the embedded inclusions more slowly than the outer meniscus.
  vec2 offset=fract(vec2(uSeed*.371,uSeed*.689));
  offset+=vec2(.014*sin(t*1.27),.009*cos(t*.72))+.011*vRipple*R.xy;
  vec2 strata=local.xy+vec2(.29,-.37)*local.z;
  vec2 samplePos=offset+.24*grain*(strata+.42*orient*T.xy+.11*V.xy);
  vec3 pocket=texture2D(uSurface,samplePos+vec2(.0,-uTime*.0014)).rgb;
  vec3 core=texture2D(uSurface,offset+.19*(strata+.8*orient*T.xy-.16*V.xy)).rgb;
  float sugar=(pocket.r*.68+core.r*.32-.46)*uSurfaceMix;
  float zest=smoothstep(.53,.88,pocket.r)*uSurfaceMix;
  float juice=.5+.5*sin(5.2*d.y+2.7*d.x+3.*sugar+.75*sin(4.8*T.x+t));
  vec3 nectar=mix(brand,sqrt(brand),.32);
  vec3 pulp=mix(nectar,glass,juice*.55);
  float shell=exp(-sq((r-.74)*5.));
  float effervescence=kind==2.?1.68:(kind==0.?.10:.45);
  sugar*=min(1.,effervescence+.27);
  zest*=min(1.,effervescence+.18);
  col+=pulp*(.04+shell*(.128+.15*juice+.39*sugar+.12*zest));
  col+=mix(pulp,vec3(1.,.7,.32),.16)*.51*zest*shell;
  float gas=pocket.g;
  // Veiling at the front of the lens keeps small inclusions behind the type.
  float veil=smoothstep(.47,.81,r)*(1.-smoothstep(.86,1.,r));
  float clarity=(.024+.48*veil)*effervescence;
  vec2 sides=vec2(dFdx(gas),dFdy(gas));
  float pearl=smoothstep(.17,.58,gas)*uSurfaceMix*clarity;
  float lip=exp(-sq((gas-.41)*4.))*pearl;
  col*=1.-.54*pearl;
  col+=vec3(.7,.91,1.)*(lip*.25+max(0.,dot(sides,vec2(.88,-.9)))*pearl*.83);
  col+=pulp*core.g*uSurfaceMix*.10*effervescence;
  // Each recipe has a distinct cross section, not just a different tint.
  vec2 lit=orient*mix(d,N.xy,.33);
  float flank=dot(lit,vec2(.62,-.78));
  if(kind<.5){
    // Clear centre, thick chromatically split double wall and concentrated caustic.
    float bow=f-.57+.075*flank+.024*sin(7.*local.x+t);
    col*=.46+.34*rim;
    col+=mix(nectar,vec3(1.),.33)*veil*exp(-sq(bow*46.))*.92;
    col+=film*veil*exp(-sq((bow+.052)*31.))*.68;
    col+=nectar*veil*smoothstep(.21,.88,flank)*.81;
  }else if(kind<1.5){
    // Nacre. Thin interference layers curve around a cloudy core.
    float layer=grain*(6.1*strata.x+3.6*strata.y)+4.*f+1.7*sin(4.*local.y+t)+sugar*6.;
    vec3 opal=.5+.5*cos(layer+vec3(0.,2.13,4.63));
    float nacre=.31+.69*smoothstep(-.9,.75,sin(layer*.72+2.*local.z));
    col+=veil*nacre*(.36*mix(opal,brand,.43)+.19*opal*opal);
    col+=mix(polar,vec3(1.),.72)*shell*(.015+.21*pow(.5+.5*cos(layer*2.2),6.));
  }else if(kind<2.5){
    col+=pulp*veil*(.19+1.2*core.g*uSurfaceMix);
  }else if(kind<3.5){
    // Tangled syrup ribbons seen through a second, deeper refractive layer.
    float arc=4.*strata.y+2.*strata.x+1.23*sin(4.*local.x+t*.48+local.z);
    float vein=sin(3.4*grain*arc+2.1*sin(arc*1.3-t)+8.*sugar+3.*T.y);
    col*=.62+.34*vein;
    col+=veil*(mix(brand,polar,.36)*.97*smoothstep(.08,1.,vein)
      +mix(brand,vec3(1.),.65)*exp(-sq((vein+.52)*6.))*.83);
  }else{
    col+=veil*film*.44*smoothstep(-.42,.88,sin(9.*R.x+4.*R.y+t));
  }
  col+=nectar*exp(-sq((r-.69)*5.5))*smoothstep(-.4,.85,flank)*.37;
  col+=mix(brand,vec3(1.,.81,.46),.2)*zest*shell*.31;
  // Follow the light through both interfaces to the chamber wall. Project
  // the hit with the live camera, including the offset used by cinema mode.
  float lensRadius=length(modelMatrix[0].xyz);
  float chord=max(0.,-2.*dot(N,T));
  vec3 exitNormal=normalize(N+chord*T);
  vec3 ray=refract(T,-exitNormal,1./eta);
  mat3 toWorld=transpose(mat3(viewMatrix));
  vec3 positionWS=cameraPosition-toWorld*vV;
  vec3 path=T*(chord*lensRadius);
  vec3 exitWS=positionWS+toWorld*path;
  vec3 rayWS=toWorld*ray;
  float travel=wallDistance(exitWS,rayWS);
  vec4 clip=projectionMatrix*vec4(path-vV+travel*ray,1.);
  vec2 uv=.5+.5*clip.xy/max(1.,clip.w);
  vec2 border=min(uv,1.-uv);
  float visible=smoothstep(0.,.065,min(border.x,border.y))*step(1.,clip.w);
  // Slight dispersion at oblique angles. Fall back to the environment
  // beyond the screen rather than stretching its last row of pixels.
  vec2 split=ray.xy*(.001+.005*rim+.002*vRipple);
  vec3 chamber=texture2D(uFrame,uv).rgb;
  chamber.r=texture2D(uFrame,uv-split).r;
  chamber.b=texture2D(uFrame,uv+split).b;
  vec3 sky=texture2D(uSpace,.5+uPan+.61*ray.xy).rgb;
  vec3 behind=mix(sky,chamber,visible*.94);
  vec3 reflected=texture2D(uSpace,.5+uPan+.63*R.xy).rgb;
  // Nearby lenses refracted through the far surface have a tinted rim
  // and a dim centre. Use the same three neighbours as the front reflection.
  vec3 exitPoint=vD*lensRadius+path;
  // A second, inverted image of the studio panels travels through the gel.
  vec3 through=studioLights(exitWS/uHalf.y,rayWS,.09+.22*(1.-gloss))*1.85;
  for(int j=0;j<3;j++){
    vec4 other=uNeighbor[j];
    if(other.w<=0.) continue;
    vec3 delta=(other.xyz-exitPoint)/other.w;
    float along=dot(delta,ray);
    float miss=length(delta-ray*along);
    float width=clamp(fwidth(miss)+.11-.08*gloss,.04,.65);
    float disc=smoothstep(.0,.65,along)*(1.-smoothstep(1.-width,1.+width,miss));
    float lip=exp(-sq((miss-.82)/(.08+width)));
    through+=uNeighborColor[j]*disc*(.16+1.22*lip);
  }
  // Beer-Lambert attenuation along the refracted chord. The polished
  // surface and neighboring reflections sit outside the tinted liquid.
  // Carry the dye across the shoulders without lifting the text backdrop.
  float shoulder=smoothstep(.30,.72,r)*(1.-smoothstep(.90,1.04,r));
  col+=nectar*shoulder*(.17+.19*juice+.16*zest);
  // Preserve secondary channels in amber and turquoise through thick glass.
  vec3 absorption=vec3(.14)+1.22*(1.-sqrt(clamp(glass,0.,1.)));
  col=(col+(behind*behind+through)*(.054+.86*veil)*(.45+nectar))*exp(-chord*absorption);
  float f0=sq((1.-eta)/(1.+eta));
  float fresnel=f0+(1.-f0)*pow(rim,5.);
  col+=reflected*reflected*(.06+1.34*fresnel)*mix(vec3(1.),brand,.57*shoulder);
  // Reflect adjacent drops as curved discs, using the deformed surface
  // as the origin of a view-space ray. Softer finishes blur their edges.
  for(int j=0;j<3;j++){
    vec4 other=uNeighbor[j];
    if(other.w<=0.) continue;
    vec3 toward=(other.xyz-vD*lensRadius)/other.w;
    float projection=dot(R,toward);
    float miss=length(toward-R*projection);
    float blur=.46-.35*gloss+min(.52,fwidth(miss));
    float litSide=smoothstep(0.,.45,projection);
    float disc=litSide*(1.-smoothstep(.82-blur,.98+blur,miss));
    float lipLight=litSide*exp(-sq((miss-.81)/blur));
    float distanceToCenter=max(.001,length(toward));
    float facing=max(0.,dot(N,toward)/distanceToCenter);
    float contact=facing*(1.-smoothstep(.94,1.48,distanceToCenter));
    col*=1.-.56*contact;
    col+=uNeighborColor[j]*(.19*disc+.62*lipLight+.24*contact);
  }
  float caustic=.57+.43*sin(5.*a+t+.8*sin(8.*T.x+uTime*.43));
  float edge=f-.22-.21*gloss-.062*sin(3.*a+t)-.05*sugar;
  vec3 accent=uSeed<5. ? brand.gbr : brand.brg;
  col+=mix(brand,accent,.38*caustic)*exp(-sq(edge*11.))*(.12+.56*caustic);
  col+=film*.26*exp(-sq((edge+.042)*40.))*caustic;
  // Separate the inner lens from a thin, quote-colored outer rim.
  col*=1.-(.43+.25*gloss)*exp(-sq((f-.285)*13.));
  col+=ink*(.31+1.35*uGlowAmt)*exp(-sq((f-.155)*14.));
  col+=mix(ink,polar,.38)*pow(rim,6.)*(1.14+hit);
  vec3 keyDir=normalize(keyCenter-positionWS/uHalf.y);
  float pixel=max(length(dFdx(vD)),length(dFdy(vD)));
  float air=smoothstep(.49,.67,r)*(1.-smoothstep(.85,.96,r));
  col=airPockets(col,toWorld*vD,toWorld*T,keyDir,pixel,air*min(1.,.64+.31*effervescence),eta);
  vec3 reflectedWS=toWorld*R;
  vec3 panels=studioLights(positionWS/uHalf.y,reflectedWS,.04+.27*sq(1.-gloss));
  col+=panels*(.40+1.8*gloss)*(.56+4.*fresnel);
  // A narrow vertical strip reflected by the curved side of the drop.
  // Its apparent width grows with roughness and the pixel footprint.
  vec3 toStrip=vec3(-2.5,.18,-1.42)-positionWS/uHalf.y;
  vec2 strip=reflectedWS.yz+toStrip.yz*(reflectedWS.x/max(.1,-toStrip.x));
  float width=.024+.05*(1.-gloss)+min(.18,fwidth(strip.y));
  float softbox=exp(-sq(strip.y/width)-sq(strip.x*2.3))*smoothstep(.24,.62,-reflectedWS.x);
  col+=vec3(.76,.91,1.)*softbox*(.45+gloss)*(1.+1.8*fresnel);
  // One internal reflection at the back produces a curved, tinted image
  // of the overhead panels on the opposite side of the outer highlight.
  vec3 bounce=reflect(T,exitNormal);
  vec3 secondNormal=normalize(exitNormal+chord*bounce);
  vec3 secondRay=refract(bounce,-secondNormal,1./eta);
  vec3 secondExit=exitWS+toWorld*bounce*(chord*lensRadius);
  vec3 echo=studioLights(secondExit/uHalf.y,toWorld*secondRay,.065+.18*(1.-gloss));
  col+=echo*mix(glass,vec3(1.),.52)*shoulder*(.22+3.2*fresnel);
  col+=mix(glass,ink,.45)*hit*pow(rim,.8)*1.3;
  // Dark and bright sides of the meniscus, refracted smoke in front of the lens.
  col*=1.-.51*exp(-sq((f-.44)*14.));
  vec3 p=positionWS/uHalf;
  vec3 qFog=p*vec3(.55,.68,.47);
  float wind=uSmokeTime*.134;
  vec2 mist=texture(uFog,qFog+vec3(wind,-wind*.48,.31*wind)).rg;
  float depth=clamp(wallDistance(positionWS,toWorld*V)/(2.*uHalf.y),0.,1.);
  col+=(vec3(.58,.16,1.)*smoothstep(.57,.86,mist.r)+vec3(.01,.7,1.)*
    smoothstep(.54,.94,mist.g))*depth*veil*.27;
  float foc=R.x+.19*R.y+.04*sin(11.*R.y+t);
  col+=mix(polar,vec3(1.),.67)*exp(-abs(foc-.52)*53.)*pow(rim,1.9);
  col+=mix(brand,vec3(.92,.99,1.),.42)*vRipple*.59*veil;
  // Glass medallion and a shadow cast onto the recessed quote plane.
  vec2 seal=d-vec2(.0,.375);
  float radius=length(seal);
  float aa=max(.005,fwidth(radius));
  float badge=1.-smoothstep(.221-aa,.221+aa,radius);
  vec4 logo=texture2D(uLogo,seal/.433+.5);
  float luminance=dot(uLogoTint,vec3(.2126,.7152,.0722));
  vec3 backing=luminance>.46 ? vec3(.006,.017,.038) : vec3(.84,.91,.99);
  // A recessed bevel around the logo catches the key on one side and
  // casts a short shadow into the dye on the other.
  vec3 keyView=mat3(viewMatrix)*keyDir;
  vec2 keyXY=vec2(dot(keyView,right),dot(keyView,cross(front,right)));
  float facing=dot(seal/max(radius,.001),keyXY);
  col*=1.-.76*spot(seal+.048*keyXY,vec2(3.8));
  col*=1.-.57*exp(-sq((radius-.251)/max(aa,.015)));
  col=mix(col,mix(backing,logo.rgb,logo.a*uHasLogo),badge);
  float edgeLight=exp(-sq((radius-.235)/max(aa,.009)));
  col+=mix(glass,vec3(.84,.95,1.),.54)*edgeLight*(.26+.94*max(0.,facing));
  col+=vec3(.78,.92,1.)*.32*max(0.,-facing)*exp(-sq((radius-.217)/max(aa,.006)));
  float shade=(1.-smoothstep(.38,.85,r))*(1.-smoothstep(.0,.14,d.y));
  col=mix(col,vec3(.001,.003,.012)+glass*.019,shade*.90);
  vec2 textUV=(d+vec2(0.,.272))/vec2(1.58,.79)+.5;
  vec4 caption=texture2D(uCaption,textUV);
  col=mix(col,caption.rgb*1.3,caption.a*(1.-step(.5,max(abs(textUV.x-.5),abs(textUV.y-.5)))));
  col=mix(col,col*.09+vec3(.002,.005,.018),uDim);
  gl_FragColor=vec4(col,uGhost*mix(.96+.04*rim,1.,max(badge,caption.a)));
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

export const SKY_VERT = /* glsl */ `
varying vec2 vUv;
void main(){vUv=uv;gl_Position=vec4(position.xy,.9999,1.);}
`;
export const SKY_FRAG = /* glsl */ `
uniform sampler2D uSpace;
uniform vec2 uPan,uCover;
uniform vec3 uMood;
varying vec2 vUv;
void main(){
  vec3 gas=texture2D(uSpace,.5+(vUv-.5)*uCover+uPan).rgb;
  float fade=1.-.56*smoothstep(.39,.79,length(vUv-.5));
  gl_FragColor=vec4((mix(vec3(dot(gas,vec3(.21,.72,.07))),gas,.52)*vec3(.24,.31,.43)+.021*uMood)*fade,1.);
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
