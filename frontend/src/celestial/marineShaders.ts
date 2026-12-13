export const marineMotion = /* glsl */ `
#ifdef SHOAL
 float beat=seed+t*(5.7+1.1*sin(seed));
 float bend=max(0.,p.x+.38);
 float swing=beat-2.71*p.x;
 #ifdef PUFFER
   bend*=.52;
 #endif
 v.z+=.166*bend*bend*sin(swing);
 N.x-=N.z*.166*bend*(2.*sin(swing)-2.71*bend*cos(swing));
 if(pattern.x==5.)v.z+=sign(p.z)*.13*pattern.y*sin(beat*1.22);
 if(pattern.x==7.)v.y+=.135*pattern.y*sin(beat*.46-5.*pattern.y);
#endif
#ifdef TURTLE
 if(pattern.x>=7.){
   float u=pattern.y;
   float wave=1.86*t+seed-.96*u;
   float angle=pattern.x==7.?.725*sin(wave)-.13:.26*sin(wave+1.);
   float side=sign(p.z);
   mat2 paddle=mat2(cos(angle),-side*sin(angle),side*sin(angle),cos(angle));
   vec2 joint=vec2(-.06,side*.426);
   v.yz=joint+paddle*(v.yz-joint);
   v.x+=.247*u*cos(wave);
   N.yz=paddle*N.yz;
 }else if(p.x< -1.07){
   v.y+=.087*smoothstep(1.07,1.31,-p.x)*sin(1.86*t+seed+.37);
 }
#endif
#ifdef DOLPHIN
 float reach=max(0.,p.x+.24);
 float beat=3.64*t+seed-1.46*p.x;
 v.y+=.125*reach*reach*sin(beat);
 N.x-=N.y*.125*reach*(2.*sin(beat)-1.46*reach*cos(beat));
#endif
#ifdef OCTOPUS
 float jet=2.51*t+seed;
 if(pattern.x==4.){
   float u=pattern.y;
   float a=atan(v.z,v.x);
   float wave=jet-3.75*u+.32*sin(a*3.);
   v.xz*=1.+.29*u*cos(wave);
   v.x+=.19*u*u*sin(2.05*wave+a);
   v.y+=.37*u*sin(wave);
 }else if(pattern.x==0.){
   v.xz*=1.+.107*sin(jet)*smoothstep(.21,.73,p.y);
 }
#endif
`;

export const marinePigment = /* glsl */ `
#ifdef SHOAL
 if(style==0.||style>=4.){
   float tint=.5+.5*sin(2.41*seed);
   float belly=1.-smoothstep(-.41,.14,p.y);
   float rim=line(u-1.,.084);
   float ribs=.5+.5*cos(30.*motif.z+u*3.);
   #ifdef CLOWN
     c=mix(vec3(1.,.116,.031),vec3(1.,.62,.027),tint);
     float band=min(abs(p.x+.45-.21*p.y)-.081,abs(p.x-.092+.37*p.y+.073*cos(9.*p.y))-.118);
     band=min(band,abs(p.x-.648+.09*p.y)-.058);
     if(style==0.||style==6.){
       c=mix(c,ink,1.-smoothstep(.036,.058,band));
       c=mix(c,pearl,1.-smoothstep(-.011,.009,band));
     }
     if(style==4.||style==5.)c=mix(c,ink,smoothstep(.79,.89,u));
   #endif
   #ifdef TANG
     c=mix(vec3(.089,.167,.97),vec3(.018,.791,.982),tint);
     float sash=p.y-.14+.25*p.x*p.x;
     float spot=length((p.xy-vec2(.24,.044))*vec2(1.42,3.1));
     c=mix(c,ink,1.-smoothstep(.15,.184,abs(sash)));
     c=mix(c,vec3(.026,.47,.98),1.-smoothstep(.244,.277,spot));
     if(style==4.||style==5.)c=mix(ink,vec3(1.,.867,.063),smoothstep(.1,.21,u)*(1.-smoothstep(.83,.97,abs(motif.z))));
     if(style==6.)c*=.49;
   #endif
   #ifdef IDOL
     float stripe=p.x+.195*p.y-.47*p.y*p.y;
     c=mix(pearl,vec3(1.,.751,.021),smoothstep(-.36,.045,stripe));
     c=mix(c,ink,1.-smoothstep(.146,.177,min(abs(stripe+.434),abs(stripe-.274))));
     if(style==4.)c=mix(ink,pearl,rim);
     if(style==7.)c=pearl;
   #endif
   #ifdef ANTHIAS
     c=mix(vec3(1.,.17,.067),vec3(.756,.037,.862),tint);
     c=mix(c,mix(vec3(1.,.79,.09),vec3(1.,.22,.52),tint),smoothstep(-.17,.245,p.y+.1*p.x));
     glow+=vec3(1.,.54,.87)*line(p.y+.054+.094*p.x,.017)*.74;
     if(style>=4.)c=mix(c,vec3(1.,.266,.55),.44);
   #endif
   #ifdef PUFFER
     vec2 cell=vec2(p.x*5.3,atan(motif.w,motif.z)*3.1831);
     cell.x+=.5*floor(cell.y);
     c=mix(vec3(1.,.584,.071),vec3(.17,.832,.664),tint);
     c=mix(c,pearl,1.-smoothstep(-.21,.027,p.y+.051*cos(4.*p.x)));
     if(style==0.)c=mix(c,ink,.93*line(length(fract(cell)-.5),.126)*smoothstep(-.18,.19,p.y));
     if(style==6.)c=mix(c,pearl,u);
   #endif
   c=mix(c,pearl,.165*belly);
   if(style==0.){
     float angle=atan(motif.w,motif.z);
     float scales=.5+.5*cos(69.*p.x+2.*sin(20.*angle));
     glow+=.112*scales*pearl*(1.-smoothstep(.056,.135,fwidth(p.x)));
   }else{
     c*=.864+.22*ribs;
     glow+=.27*rim*pearl;
   }
   c*=.92+.19*grain;
   glow+=.124*c;
 }
#endif
#ifdef TURTLE
 if(style==4.){
   // Staggered hexagons, with a dark suture and concentric growth rings.
   vec2 uv=vec2(p.x,p.z)*vec2(2.28,2.39);
   vec2 grid=vec2(1.,1.73205);
   vec2 a=mod(uv,grid)-grid*.5,b=mod(uv+grid*.5,grid)-grid*.5;
   vec2 local=dot(a,a)<dot(b,b)?a:b;
   vec2 tile=uv-local;
   vec2 q=abs(local);
   float edgeDist=2.*max(q.x,dot(q,vec2(.5,.866025)));
   float band=.52+.44*sin(31.*edgeDist+9.*grain);
   float hue=.48+.38*cos(dot(tile,vec2(10.03,3.71))+seed);
   c=mix(vec3(.039,.249,.212),vec3(.52,.287,.065),hue);
   c*=.68+.52*band+.76*grain;
   c=mix(c,vec3(.03,.084,.06),smoothstep(.813,.917,edgeDist));
   glow+=vec3(1.,.775,.293)*.91*line(edgeDist-.94,.032);
 }else if(style==5.||style==6.){
   c=mix(vec3(.92,.623,.233),vec3(1.,.954,.73),grain);
   c*=.9+.1*cos(26.*p.x);
 }else if(style==0.||style>=7.){
   vec2 uv=vec2(p.x+.38*p.y,p.y+abs(p.z)) * 6.7;
   uv.x+=.5*floor(uv.y);
   float d=length(fract(uv)-.5);
   c=mix(vec3(.051,.284,.239),vec3(.62,.78,.314),smoothstep(.315,.49,d));
   c+=.14*grain;
 }
#endif
#ifdef DOLPHIN
 if(style==0.||style==4.){
   float band=p.y+.197-.119*sin(2.73*p.x);
   c=mix(vec3(.052,.168,.32),vec3(.24,.72,.882),smoothstep(-.425,.067,-p.y));
   if(style==0.)c=mix(pearl,c,smoothstep(-.047,.017,band));
   glow+=.135*pearl*line(band-.081,.024);
   c*=.91+.21*grain;
 }
#endif
#ifdef OCTOPUS
 if(style==0.||style==4.){
   c=mix(vec3(.62,.068,.285),vec3(1.,.354,.092),.5+.5*cos(seed+2.3*grain+.64*p.y));
   float dots=texture2D(stone,skin*2.73).r;
   c+=vec3(.48,.311,.12)*smoothstep(.59,.78,dots);
   if(style==4.){
     float cups=length(vec2(fract(13.*u)-.5,abs(motif.z)-.369));
     c=mix(c,vec3(1.,.784,.597),line(cups-.204,.081)*step(motif.w,0.));
   }
 }
#endif
`;
