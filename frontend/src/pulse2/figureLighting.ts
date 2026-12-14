// UV.x identifies the finish on Lyra's single skinned mesh. UV.y stores
// the lip mask (inverted on glTF export) or the coordinate around a lock.
export const figureLighting = /* glsl */ `
{
 vec3 N=normalize(normal), V=normalize(vViewPosition), R=reflect(-V,N);
 vec3 keyDir=normalize(vec3(-.57,.74,.68));
 vec3 backDir=normalize(vec3(.74,.37,-.45));
 float key=max(0.,dot(N,keyDir));
 float back=max(0.,dot(N,backDir));
 float rim=pow(1.-clamp(dot(N,V),0.,1.),2.6);
 float sheen=pow(max(0.,dot(R,keyDir)),27.);
 float strip=pow(max(0.,1.-abs(R.x+.51+.2*R.y)),12.);
 float ao=clamp(vAO,.0,1.);
 vec3 p=vRest;
 float x=abs(p.x), y=p.y, id=vFinish.x;
 vec3 glow=mix(mix(vec3(.031,.69,1.),uMood,.18),mix(vec3(1.,.42,.068),vec3(1.,.135,.018),uIgnition),uRally);
 vec3 pearl=mix(vec3(.54,.95,1.),vec3(1.,.75,.39),uRally);
 vec3 alloy=mix(vec3(.28,.48,.78),vec3(.84,.363,.074),uRally);
 vec3 gilt=alloy*(.16+.82*key+1.36*strip)+pearl*(1.5*sheen+rim*.8)+glow*back;
 float pulse=pow(.5+.5*cos(13.*y-3.*uTime),4.);
 vec3 body;
 if(id<.5 && y<1.545){
   // Midnight enamel, pearl shoulder panels and gold edges cut on the bias.
   float arm=smoothstep(.17,.24,x);
   float gauntlet=smoothstep(.31,.355,x);
   float shoulder=smoothstep(1.36,1.46,y+.21*x)*smoothstep(.074,.175,x);
   float boot=1.-smoothstep(.45,.51,y+.28*(x-.14));
   float bodice=y-.53*x-.022*sin(22.*x);
   float neckline=abs(y-1.409-.49*x+.019*cos(x*26.));
   float belt=abs(bodice-1.075);
   float waist=abs(x-.082-.033*cos((y-1.)*12.)-.18*(p.z-.08));
   float flank=waist+max(0.,y-1.32)+max(0.,1.-y);
   float leg=abs(x-.115-.063*sin(5.6*y)-.24*p.z)+max(0.,y-1.03);
   float trim=min(min(neckline,belt),min(flank,leg));
   trim=mix(trim,min(abs(x-.361),abs(x-.465)),arm);
   trim=min(trim,min(abs(y-1.532),abs(y-.49+.31*(x-.14))));
   float aa=clamp(fwidth(trim),.0007,.003);
   float thread=1.-smoothstep(.001,.003+aa,trim);
   float fillet=1.-smoothstep(.006,.009+aa,trim);
   float inlay=1.-smoothstep(.0008,.0018+aa,abs(trim-.014));
   float shell=max(shoulder,max(.86*boot,.72*gauntlet));
   float detail=.5+.5*sin(299.*y+98.*x+29.*p.z);
   vec3 ink=mix(vec3(.014,.034,.097),vec3(.048,.014,.07),uRally);
   vec3 satin=mix(ink,vec3(.19,.24,.34),shell);
   body=satin*(.32+.97*key+.12*detail*shell+strip)+pearl*(.15*strip+.54*sheen)+glow*.36*back;
   float core=length(vec2(x,(y-1.407)*.72))+max(0.,.06-p.z);
   body=mix(body,gilt,clamp(fillet+.73*inlay,0.,1.));
   // Nested ribs under the diamond clasp, hand-stitched panels and bracers.
   float rib=abs(fract((bodice-.045)*19.)-.5);
   float piping=(1.-smoothstep(.016,.067,rib))*smoothstep(1.12,1.19,y)
               *(1.-smoothstep(1.26,1.41,y))*(1.-smoothstep(.054,.135,x));
   float studs=length(vec2(x*1.4,abs(y-1.406)-.026));
   float clasps=1.-smoothstep(.004,.009,studs);
   float enamel=1.-smoothstep(.011,.016,x+abs(y-1.406)*.72);
   float arc=abs(length(vec2(x*1.12,(y-1.405)*.69))-.048);
   float line=(1.-smoothstep(.001,.004,arc))*smoothstep(.074,.104,p.z);
   body=mix(body,gilt,clamp(.55*piping+clasps+line,0.,1.));
   body=mix(body,pearl+glow, enamel);
   body*=.17+.83*ao;
   body+=(pearl*.35+glow)*(.39+.53*pulse+uBeat)*thread;
   body+=(glow+pearl)*exp(-core*85.)*(.67+uBeat+.69*uIgnition);
   body+=glow*rim*(.57+.34*uEnergy)+pearl*rim*rim*.72;
 }else if(id<.5){
   // Soft wrap lighting, blush and the sculpted lip boundary.
   float blush=exp(-dot((vec2(x,y)-vec2(.043,1.663))*vec2(52.,73.),
                        (vec2(x,y)-vec2(.043,1.663))*vec2(52.,73.)));
   vec3 skin=mix(vec3(1.,.592,.428),vec3(1.,.329,.286),.43*blush);
   float bow=1.623+.0008*sin(x*254.)+.001*smoothstep(.012,.023,x);
   float lip=(1.-smoothstep(.004,.009,abs(y-bow)))*(1.-smoothstep(.013,.024,x));
   skin=mix(skin,vec3(.71,.151,.183),lip*smoothstep(.04,.65,1.-vFinish.y));
   skin*=1.-.31*exp(-abs(y-1.621-.002*smoothstep(.011,.022,x))*1170.)*lip;
   float wrap=clamp(.57+.43*dot(N,keyDir),0.,1.);
   body=skin*(.18+.93*wrap*wrap)+.17*sheen+glow*back*.25;
   body*=.24+.76*ao;
   body+=pearl*rim*.22;
 }else if(id<1.5){
   vec2 eye=vec2(x-.031,y-1.6915);
   float r=length(eye)*141.;
   vec3 iris=mix(vec3(.01,.043,.09),glow,.24)*(1.2-.75*smoothstep(.6,1.,r));
   iris*=smoothstep(.42,.58,r);
   body=mix(iris,vec3(.83,.81,.85),smoothstep(.93,1.1,r))*(.29+.71*ao);
   body+=2.1*exp(-length(eye-vec2(.002,.002))*880.);
 }else if(id<2.5){
   body=vec3(.019,.008,.029)*(.59+key);
 }else if(id<3.5 || id>5.5){
   float streak=.5+.5*cos(vFinish.y*175.93+sin(61.*y));
   float silk=pow(max(0.,1.-abs(R.y-.38)),6.);
   vec3 root=vec3(.015,.006,.047);
   vec3 tip=mix(vec3(.31,.68,.96),vec3(.89,.53,.35),uRally);
   vec3 hair=mix(root,tip,.08+.73*(1.-smoothstep(1.25,1.85,y)));
   body=hair*(.36+key+.34*streak)+vec3(.64,.58,1.)*(.093*strip+.17*silk+.22*sheen);
   body*=.26+.74*ao;
   body+=pearl*(.14+.24*streak)*rim+glow*.39*back;
 }else if(id<4.5){
   body=gilt;
 }else{
   body=glow*(.44+key+uBeat)+pearl*(.22+rim+sheen);
 }
 gl_FragColor=vec4(body,1.);
}
`;
