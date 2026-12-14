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
   // Soft fill and a warm terminator keep the shaded side of the face luminous.
   vec2 cheek=(vec2(x,y)-vec2(.044,1.663))*vec2(48.,67.);
   vec2 lid=(vec2(x,y)-vec2(.035,1.695))*vec2(43.,103.);
   float blush=exp(-dot(cheek,cheek));
   float shade=exp(-dot(lid,lid));
   vec3 skin=mix(vec3(1.,.701,.625),vec3(1.,.265,.301),.40*blush);
   skin=mix(skin,vec3(.26,.061,.091),.67*shade);
   // Taper the brow from its feathered inner edge to the arch.
   float t=clamp((x-.012)/.043,0.,1.);
   float arc=1.707+.0063*sin(2.86*t)-.003*t*t*t;
   float width=.0029-.0025*t*t;
   float hairline=sin(6200.*x-(y-arc)*(2200.+3400.*t));
   float brow=1.-smoothstep(width*.37,width+.0012,abs(y-arc+.00032*hairline));
   brow*=smoothstep(.102,.121,p.z)*smoothstep(.011,.019,x)*(1.-smoothstep(.052,.056,x));
   skin=mix(skin,vec3(.068,.038,.044),brow*(.88+.065*hairline));
   vec2 tip=(vec2(x,y)-vec2(.0,1.659))*vec2(78.,113.);
   skin=mix(skin,vec3(1.,.31,.29),.23*exp(-dot(tip,tip)));
   vec2 nostril=(vec2(x,y)-vec2(.0078,1.652))*vec2(260.,570.);
   skin*=1.-.68*exp(-dot(nostril,nostril));
   float edge=smoothstep(.002,.026,x);
   float smile=1.623+.00295*edge+.00055*cos(360.*x);
   float bow=1.629+.0021*exp(-pow(abs(x-.0055)*214.,2.))-.004*edge;
   float lower=smile-.0085*(1.-edge*edge);
   float lip=smoothstep(lower-.0027,lower+.0016,y)*(1.-smoothstep(bow-.0017,bow+.0022,y));
   lip*=smoothstep(.0,.09,1.-vFinish.y)*(1.-smoothstep(.021,.026,x));
   vec3 rose=mix(vec3(.86,.242,.248),vec3(.66,.138,.157),smoothstep(smile-.002,smile+.001,y));
   skin=mix(skin,rose,lip);
   skin*=1.-.55*exp(-abs(y-smile)*895.)*lip;
   skin+=.14*exp(-abs(y-1.619)*780.-x*68.)*lip;
   if(id>.12) skin=mix(vec3(.93,.298,.246),vec3(1.,.685,.595),smoothstep(.28,.92,ao));
   float wrap=clamp(.60+.4*dot(N,keyDir),0.,1.);
   vec3 fill=mix(vec3(.41,.314,.337),vec3(1.13,1.09,1.04),wrap*wrap);
   body=skin*fill*mix(vec3(.49,.322,.297),vec3(1.),ao);
   body+=(.09+.27*lip)*sheen+glow*back*.11+pearl*rim*.09;
 }else if(id<1.5){
   float gaze=.00114*sin(.91*uTime)+.00039*tanh(6.*sin(1.87*uTime));
   vec2 eye=vec2(abs(p.x-gaze)-.0305,y-1.689-.00038*cos(1.32*uTime))/.00825;
   float r=length(eye);
   float rays=.5+.5*cos(41.*atan(eye.y,eye.x)+r*11.);
   float light=1.-smoothstep(-.94,.57,eye.y);
   vec3 iris=mix(vec3(.012,.044,.049),vec3(.063,.498,.403),(.72+.28*rays)*light);
   iris+=vec3(.18,.103,.022)*exp(-abs(r-.54)*12.)*rays;
   iris=mix(vec3(.004,.006,.015),iris,smoothstep(.405,.53,r)*(1.-smoothstep(.75,1.,r)));
   vec3 white=mix(vec3(.92,.818,.78),vec3(.54,.255,.253),smoothstep(1.23,2.45,r));
   body=mix(iris,white,smoothstep(.96,1.08,r))*(.39+.61*ao)*(.61+.39*light);
   eye.x*=sign(p.x);
   body+=vec3(.059,.075,.097)*exp(-abs(eye.y-.40)*9.)*(1.-smoothstep(.7,1.,r));
   body+=1.32*(1.-smoothstep(.083,.247,length(eye-vec2(-.295,.31))));
   body+=.51*(1.-smoothstep(.036,.14,length(eye-vec2(.33,-.37))));
 }else if(id<2.5){
   body=vec3(.025,.01,.017)*(.47+key);
 }else if(id<3.5 || id>5.5){
   // On the crown the coordinate runs along the part. Filter fine fibres
   // before they shrink below a pixel at the wider camera distances.
   bool crown=id>3.12 && id<3.4;
   float strand=vFinish.y*(crown ? 624.3 : 175.93)+sin(61.*y)+.53*sin(vFinish.y*43.);
   float wave=crown ? .079*sin(99.*vFinish.y+5.*p.x)+.048*sin(163.*vFinish.y) : 0.;
   float fine=1.-smoothstep(1.1,3.15,fwidth(strand));
   float streak=.5+fine*(.32*cos(strand)+.18*cos(2.*strand+1.7));
   float silk=pow(max(0.,1.-abs(R.y-.38)),6.);
   vec3 hair=mix(vec3(.29,.233,.337),vec3(.927,.882,.883),smoothstep(.05,.9,key+.29*ao));
   hair=mix(hair,vec3(.21,.74,.92),.71*(1.-smoothstep(1.07,1.54,y)));
   body=hair*(.419+.329*key+.246*streak+wave)+vec3(.91,.94,1.)*(.086*strip+.173*silk+.098*sheen);
   body*=.44+.56*ao;
   body+=pearl*(.089+.138*streak)*rim+glow*.18*back;
 }else if(id<4.5){
   body=vec3(.98,.54,.135)*(.33+.91*key+1.52*strip)+pearl*(1.6*sheen+rim*.76);
 }else{
   body=vec3(.015,.96,.726)*(.32+key+uBeat)+pearl*(.11+rim+sheen);
 }
 gl_FragColor=vec4(body,1.);
}
`;
