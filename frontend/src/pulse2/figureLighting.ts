// All tailoring is evaluated in rest space. Facets, piping and fabric
// therefore follow the original motion capture even through the dive.
export const figureLighting = /* glsl */ `
{
 vec3 N=normalize(normal);
 vec3 V=normalize(vViewPosition);
 vec3 R=reflect(-V,N);
 vec3 left=normalize(vec3(-.65,.78,.48));
 vec3 right=normalize(vec3(.72,.29,-.32));
 float key=max(0.,dot(N,left));
 float sun=max(0.,dot(N,right));
 float rim=pow(1.-clamp(dot(N,V),0.,1.),2.38);
 float silk=pow(max(0.,dot(R,left)),22.);
 float back=pow(max(0.,dot(R,right)),7.);
 float fill=max(0.,N.y*.46+.54);
 float strip=pow(max(0.,1.-abs(R.x+.51+.2*R.y)),12.);
 float ao=pow(max(.001,vAO),1.5);
 vec3 p=vRest;
 float x=abs(p.x), y=p.y;
 float head=smoothstep(1.709,1.747,y);
 float mask=head*smoothstep(.048,.122,p.z);
 float chest=1.-smoothstep(.21,.28,x);
 float arm=smoothstep(.22,.41,x);
 float boot=1.-smoothstep(.32,.51,y);
 float gold=smoothstep(1.41,1.58,y)*smoothstep(.14,.267,x);
 float k=.04+.23*uIgnition;
 vec3 ice=mix(vec3(.033,.49,1.),uMood,.22);
 vec3 glow=mix(ice,mix(vec3(1.,.297,.042),vec3(1.,.029,.009),uIgnition),uRally);
 vec3 pearl=mix(vec3(.67,.92,1.),vec3(1.,.64,.29),uRally);
 vec3 shadow=mix(vec3(.009,.029,.079),vec3(.059,.015,.043),uRally);
 // Curving articulated breastplate, pauldrons, bracers and shin guards.
 float h=y-.27*x-.043*sin(19.*x);
 float contour=abs(fract(h*9.7+.09*sin(27.*x))-.5);
 float panel=(1.-smoothstep(.02,.044,contour))*smoothstep(.99,1.23,y)*chest;
 float collar=abs(y-1.654+.52*x-.12*p.z);
 float edge=min(collar,abs(h-1.305));
 float cuff=min(abs(x-.492),abs(x-.523));
 float seam=min(edge,mix(1.,cuff,arm));
 seam=min(seam,abs(y-.462-.17*x));
 float tracer=1.-smoothstep(.002,.004+fwidth(seam),seam);
 float spine=abs(x-.011-.015*sin(y*9.));
 float inlay=exp(-210.*spine)*smoothstep(1.1,1.28,y)*(1.-smoothstep(1.62,1.72,y));
 float cable=abs(x-.135-.052*sin(7.3*y)-.25*p.z);
 inlay+=exp(-265.*cable)*smoothstep(.13,.58,y)*(1.-smoothstep(1.15,1.39,y));
 float engraving=.5+.5*sin(y*395.+x*188.+sin(x*138.)*1.2);
 float plate=clamp(gold+.49*boot+.48*arm+panel+.65*exp(-74.*seam),0.,1.)*(1.-head);
 vec3 metal=mix(vec3(.051,.108,.186),vec3(.36,.19,.049),plate);
 metal=mix(metal,vec3(.073,.069,.106),head);
 vec3 body=shadow+metal*(.07+.61*key+.11*fill+1.28*strip+.16*engraving*plate);
 body+=pearl*(silk*1.38+back*.53);
 body+=glow*sun*(.39+uIgnition*.35);
 // A porcelain face in a dark segmented hood. Preserve the eye sockets
 // and nose bridge under key light, without lines over the expression.
 vec3 face=mix(vec3(.39,.52,.66),vec3(.67,.369,.232),uRally);
 face*=.12+1.16*key+.14*fill;
 face+=.16*pearl*silk+.38*glow*sun;
 // Closed lips, shadow under the brow and a close-cropped hairline.
 float brow=abs(y-1.891-.16*(x-.032)+6.*pow(abs(x-.031),2.));
 float socket=length(vec2((x-.035)*42.,(y-1.87)*83.));
 face*=1.-.63*exp(-socket*socket);
 face*=1.-.87*exp(-brow*424.)*smoothstep(.004,.021,x)*(1.-smoothstep(.048,.069,x));
 float mouth=exp(-abs(y-1.802+.053*x)*211.)*(1.-smoothstep(.018,.036,x));
 face=mix(face,face*vec3(.65,.24,.27),mouth);
 float hair=smoothstep(1.923,1.94,y+max(0.,.145-p.z)*.94+.009*cos(83.*x));
 float buzz=n3(p*367.);
 vec3 hairTone=vec3(.017,.015,.027)+(.12*key+.16*silk)*buzz*pearl;
 body=mix(body,face,max(mask,head*smoothstep(.086,.137,p.z)));
 body=mix(body,hairTone,hair*head);
 // Threads in the dark areas of the suit catch the travelling light.
 float fibres=sin(147.*y+12.*sin(35.*x)+p.z*60.);
 float current=fbm3(9.*p+vec3(0.,-.32*uTime,0.));
 float vein=exp(-84.*abs(current-.515+.07*sin(23.*x+12.*y)));
 float pulse=pow(.5+.5*cos(13.*y-4.*uTime),4.);
 body+=glow*(.046+.035*fibres+.4*vein)*(.54+.84*pulse)*(1.-head);
 vec3 thread=mix(glow,pearl,.32+.32*pulse);
 body=body*(.11+.89*ao)+thread*(tracer+inlay)*(.78+.92*pulse+uBeat)*(1.-head);
 body+=glow*rim*(.63+.39*uEnergy+.31*uIgnition)+pearl*pow(rim,3.)*1.28;
 vec2 eye=vec2((x-.036)*69.,(y-1.872-.09*(x-.036))*285.);
 body+=mask*pearl*exp(-dot(eye,eye))*(.42+uIgnition*.86);
 float heart=length((p-vec3(0.,1.508,.125))*vec3(1.,1.,.52));
 body+=(glow+.32)*exp(-heart*31.)*(1.+uBeat+2.*uIgnition);
 body+=glow*k*arm*pow(max(.0,x*1.56),4.)*(.51+.48*pulse);
 gl_FragColor=vec4(body,1.);
}
`;
