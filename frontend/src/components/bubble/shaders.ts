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

export const SPHERE_FRAG = /* glsl */ `
uniform highp sampler3D uFog;
uniform vec3 uHalf;
uniform sampler2D uLogo,uCaption,uSurface,uSpace;
uniform vec2 uPan;
uniform vec4 uNeighbor[3], uFinish;
uniform vec3 uNeighborColor[3];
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
  vec3 glass=mix(mix(brand,vec3(.08,.37,.62),.22),ink,.27);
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
  vec3 fruit=mix(brand,brand*brand,.39);
  vec3 nectar=mix(fruit,vec3(1.,.28,.052),smoothstep(.32,.95,brand.r)*.35);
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
  // Refract the nebula through the two interfaces of the drop. Internal
  // light pools on the side opposite the dominant reflection.
  vec3 exitNormal=normalize(N-2.*dot(N,T)*T);
  vec3 ray=refract(T,-exitNormal,1./eta);
  vec3 behind=texture2D(uSpace,.5+uPan+.61*ray.xy).rgb;
  vec3 reflected=texture2D(uSpace,.5+uPan+.63*R.xy).rgb;
  col+=behind*behind*(.054+.61*veil)*(.45+nectar);
  col+=reflected*reflected*(.09+1.3*pow(rim,2.));
  // Reflect adjacent drops as curved discs, using the deformed surface
  // as the origin of a view-space ray. Softer finishes blur their edges.
  for(int j=0;j<3;j++){
    vec4 other=uNeighbor[j];
    if(other.w<=0.) continue;
    vec3 toward=(other.xyz-vD*length(modelMatrix[0].xyz))/other.w;
    float projection=dot(R,toward);
    float miss=length(toward-R*projection);
    float blur=.46-.35*gloss+min(.52,fwidth(miss));
    float litSide=smoothstep(0.,.45,projection);
    float disc=litSide*(1.-smoothstep(.82-blur,.98+blur,miss));
    float lipLight=litSide*exp(-sq((miss-.81)/blur));
    float facing=max(0.,dot(N,normalize(other.xyz)));
    col+=uNeighborColor[j]*(.33*disc+.85*lipLight+.69*pow(facing,16.));
  }
  float caustic=.57+.43*sin(5.*a+t+.8*sin(8.*T.x+uTime*.43));
  float edge=f-.22-.21*gloss-.062*sin(3.*a+t)-.05*sugar;
  col+=mix(brand,polar,.53)*exp(-sq(edge*11.))*(.08+.42*caustic);
  col+=film*.26*exp(-sq((edge+.042)*40.))*caustic;
  // Separate the inner lens from a thin, quote-colored outer rim.
  col*=1.-(.43+.25*gloss)*exp(-sq((f-.285)*13.));
  col+=ink*(.31+1.35*uGlowAmt)*exp(-sq((f-.155)*14.));
  col+=mix(ink,polar,.38)*pow(rim,6.)*(1.14+hit);
  // Pinpoint highlights on suspended pockets of air in the gel.
  vec2 cell=samplePos*(kind==2.?53.:81.)+vec2(.0,-.16*uTime);
  vec2 id=floor(cell);
  vec2 rand=fract(sin(vec2(dot(id,vec2(17.,73.)),dot(id,vec2(67.,11.))))*415.3);
  vec2 delta=(fract(cell)-.25-.5*rand)/(.06+.16*rand.x);
  float bubble=length(delta);
  float footprint=max(length(dFdx(cell)),length(dFdy(cell)));
  float strength=smoothstep(kind==2.?.24:.56,.91,rand.y)*veil*effervescence
    *(1.-smoothstep(.21,.65,footprint));
  col*=1.-.48*strength*(1.-smoothstep(.55,1.,bubble));
  col+=strength*vec3(.74,.92,1.)*(.28*exp(-sq((bubble-.83)*4.))+
       1.45*spot(delta-vec2(-.24,.39),vec2(3.8)));
  // Reflected softbox, arched skylight and high-energy pin lights. Analytic
  // lights avoid extra scene draws per company.
  vec2 q=lit-vec2(-.39+.068*sin(t)+.09*V.x,.64+.05*V.y);
  q.y+=.19*q.x*q.x;
  q=mat2(.85,-.527,.527,.85)*q;
  q*=vec2(.6+.45*grain,.39+gloss*1.1);
  float shine=.38+.82*gloss;
  col+=vec3(.58,.84,1.)*shine*(spot(q,vec2(3.4,11.))*.21+spot(q,vec2(6.,22.))*.64);
  col+=vec3(.92,.99,1.)*shine*spot(q-vec2(.062,.017),vec2(7.,62.))*.69;
  col+=vec3(.88,.96,1.)*shine*spot(q+vec2(.105,-.013),vec2(25.,31.))*2.4;
  float clearcoat=spot(q+vec2(.018,.006),vec2(5.4,21.));
  col+=vec3(.98,.99,1.)*smoothstep(.43,.75,clearcoat)*gloss*1.12;
  col+=vec3(.97,1.,1.)*gloss*spot(q+vec2(.24,.04),vec2(42.,55.))*1.57;
  col+=polar*spot(lit-vec2(.72,.31),vec2(18.,5.))*.32;
  col+=vec3(.82,.98,1.)*gloss*spot(lit-vec2(.69,.408),vec2(39.,19.))*.98;
  col+=vec3(.82,.98,1.)*gloss*spot(lit-vec2(.64,.494),vec2(67.,54.))*1.7;
  float arch=R.y-.57+.14*R.x+.05*sin(6.*R.x+t)+.18*V.y;
  col+=vec3(.56,.82,1.)*exp(-sq(arch*20.))*smoothstep(.24,.62,rim)*.66;
  float pool=lit.y+.79-.54*lit.x*lit.x+.018*cos(8.*lit.x+t);
  col+=mix(glass,polar,.55)*exp(-sq(pool*(11.+17.*gloss))-sq(lit.x*1.95))*.76;
  col+=vec3(.91,.96,1.)*exp(-sq(pool*67.)-sq((lit.x-.25)*6.))*.84;
  col+=mix(glass,ink,.45)*hit*pow(rim,.8)*1.3;
  // Dark and bright sides of the meniscus, refracted smoke in front of the lens.
  col*=1.-.51*exp(-sq((f-.44)*14.));
  vec3 positionWS=cameraPosition-transpose(mat3(viewMatrix))*vV;
  vec3 p=positionWS/uHalf;
  vec3 qFog=p*vec3(.55,.68,.47);
  float wind=uTime*.134;
  vec2 mist=texture(uFog,qFog+vec3(wind,-wind*.48,.31*wind)).rg;
  float depth=clamp(.5-.5*p.z,0.,1.);
  col+=(vec3(.58,.16,1.)*smoothstep(.57,.86,mist.r)+vec3(.01,.7,1.)*
    smoothstep(.54,.94,mist.g))*depth*veil*.27;
  // The clear skin reflects a wide key and thin light strips over the
  // darker fruit gel. The moving fluid has a separate focal plane.
  vec2 key=orient*R.xy-vec2(-.65,.48);
  key.y+=.46*key.x+.96*key.x*key.x;
  float soft=spot(key,vec2(3.4,7.+11.*gloss));
  vec3 spectral=texture2D(uSpace,.5+uPan+.64*ray.xy+.015*N.xy).rgb;
  col+=abs(spectral-behind)*(.32+vRipple)*veil;
  col+=vec3(.82,.93,1.)*soft*(.21+smoothstep(.57,.78,soft)*gloss)*smoothstep(.5,.68,r);
  col+=vec3(.7,.88,1.)*gloss*spot(key-vec2(.014,.12),vec2(5.,46.))*.82;
  float foc=R.x+.19*R.y+.04*sin(11.*R.y+t);
  col+=mix(polar,vec3(1.),.67)*exp(-abs(foc-.52)*53.)*pow(rim,1.9);
  col+=mix(brand,vec3(.92,.99,1.),.42)*vRipple*.59*veil;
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
