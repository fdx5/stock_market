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
   float waist=abs(x-.083-.042*cos((y-.971)*16.)-.145*(p.z-.08));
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
   // Porcelain skin, a soft cheek flush and the separate inner ear shell.
   vec2 cheek=(vec2(x,y)-vec2(.043,1.663))*vec2(52.,73.);
   vec2 lid=(vec2(x,y)-vec2(.034,1.695))*vec2(47.,128.);
   float blush=exp(-dot(cheek,cheek));
   float shade=exp(-dot(lid,lid));
   vec3 skin=mix(vec3(1.,.717,.598),vec3(1.,.323,.329),.51*blush);
   skin=mix(skin,vec3(.34,.103,.156),.62*shade);
   float edge=smoothstep(.002,.024,x);
   float smile=1.623+.0037*edge;
   float bow=smile+.0057+.0016*exp(-pow(abs(x-.005)*240.,2.))-.0067*edge;
   float lower=smile-.0079*(1.-edge*edge);
   float lip=smoothstep(lower-.0013,lower+.001,y)*(1.-smoothstep(bow-.001,bow+.0015,y));
   lip*=smoothstep(.0,.16,1.-vFinish.y)*(1.-smoothstep(.021,.025,x));
   skin=mix(skin,mix(vec3(.84,.212,.245),vec3(.61,.084,.135),smoothstep(smile-.002,smile+.001,y)),lip);
   skin*=1.-.48*exp(-abs(y-smile)*910.)*lip;
   skin+=.092*exp(-abs(y-1.619)*950.-x*75.)*lip;
   if(id>.12) skin=mix(vec3(.93,.346,.293),skin,smoothstep(.28,.94,ao));
   float wrap=clamp(.59+.41*dot(N,keyDir),0.,1.);
   body=skin*(.297+.81*wrap*wrap)+(.115+.36*lip)*sheen+glow*back*.18;
   body*=.32+.68*ao;
   body+=pearl*rim*.19;
 }else if(id<1.5){
   vec2 eye=vec2(x-.031,y-1.6895)/.0085;
   float r=length(eye);
   float rays=.5+.5*cos(39.*atan(eye.y,eye.x)+r*14.);
   vec3 iris=mix(vec3(.009,.052,.089),vec3(.025,.72,.61),
                 (.72+.28*rays)*(1.-smoothstep(-.85,.7,eye.y)));
   iris=mix(vec3(.004,.008,.024),iris,smoothstep(.435,.56,r)*(1.-smoothstep(.76,.96,r)));
   body=mix(iris,vec3(.955,.925,.916),smoothstep(.97,1.06,r))*(.47+.53*ao);
   eye.x*=sign(p.x);
   body+=1.72*(1.-smoothstep(.122,.265,length(eye-vec2(-.29,.34))));
   body+=.77*(1.-smoothstep(.04,.14,length(eye-vec2(.29,-.39))));
 }else if(id<2.5){
   body=vec3(.065,.028,.036)*(.47+key);
 }else if(id<3.5 || id>5.5){
   float strand=vFinish.y*175.93+sin(61.*y);
   float fine=1.-smoothstep(1.1,3.15,fwidth(strand));
   float streak=.5+fine*(.32*cos(strand)+.18*cos(2.*strand+1.7));
   float silk=pow(max(0.,1.-abs(R.y-.38)),6.);
   vec3 hair=mix(vec3(.37,.31,.535),vec3(.837,.85,.9),smoothstep(.05,.9,key+.29*ao));
   hair=mix(hair,vec3(.21,.74,.92),.71*(1.-smoothstep(1.07,1.54,y)));
   body=hair*(.35+.398*key+.274*streak)+vec3(.91,.94,1.)*(.155*strip+.195*silk+.118*sheen);
   body*=.29+.71*ao;
   body+=pearl*(.089+.138*streak)*rim+glow*.18*back;
 }else if(id<4.5){
   body=vec3(.98,.54,.135)*(.33+.91*key+1.52*strip)+pearl*(1.6*sheen+rim*.76);
 }else{
   body=vec3(.015,.96,.726)*(.32+key+uBeat)+pearl*(.11+rim+sheen);
 }
 gl_FragColor=vec4(body,1.);
}
`;
