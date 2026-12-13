// Colours are authored in display space. A single pass at or above native DPR, no bloom buffers.
const common = /* glsl */ `
uniform float t, power, beat, burst, drift, ratio, direction, gain;
uniform vec3 dye;
uniform vec2 anchor;
uniform sampler2D stone, sky, polar, ocean, dawn, clouds;
uniform vec3 horizon, mist, sun;
uniform float road, tilt, roll, crossing, echo;
`;

export const backdrop = {
  vertexShader: `varying vec2 v;
    void main(){ v=uv; gl_Position=vec4(position.xy,1.,1.); }`,
  fragmentShader:
    common +
    /* glsl */ `
    varying vec2 v;
    float zoneWeight(float id){
      return mix(1.-step(.5,abs(id-horizon.x)),1.-step(.5,abs(id-horizon.y)),horizon.z);
    }
    vec3 vista(float zone,vec2 screen){
      float w=zone<.5?2.45:zone>6.5?3.33:3.;
      vec2 uv=screen*min(vec2(1.),vec2(ratio/w,w/ratio))*.78;
      // The lens sweeps over distant painted ridgelines. Keep atlas
      // coordinates inside their own horizon even on ultrawide displays.
      uv.x+=.5-(.09+.32*max(0.,1.-ratio/w))*sin(drift);
      uv.y+=.5-.093*sin(tilt*1.46)+.012*sin(road*.046);
      uv=clamp(uv,.012,.988);
      vec3 color=vec3(0.);
      if(zone<.5) color=texture2D(sky,uv).rgb;
      else if(zone>6.5) color=texture2D(dawn,vec2(uv.x,(uv.y+11.-zone)*.2)).rgb;
      else {
        uv.y=(uv.y+2.-mod(zone-1.,3.))/3.;
        color=zone<3.5?texture2D(polar,uv).rgb:texture2D(ocean,uv).rgb;
      }
      return color;
    }
    // A backlit planet and an inclined belt. Draw the far arc behind
    // the sphere and the near arc over its shadowed hemisphere.
    vec3 transit(vec3 skyColor,vec2 pos,float eclipse){
      vec2 q=pos-mix(vec2(.565,.283),vec2(-.39,.23),eclipse)*vec2(min(1.,ratio*.69),1.)
                -vec2(.058*sin(drift),.087*sin(tilt*1.46));
      q/=mix(.118,.19,eclipse)*min(1.,ratio*1.39);
      float r=length(q);
      if(r>3.9)return skyColor;
      vec3 fire=mix(vec3(1.,.56,.16),vec3(.57,.51,1.),eclipse);
      float theta=atan(q.y,q.x);
      vec2 uv=vec2(theta*1.90986+.027*t,r*.58-.11*t);
      float flare=texture2D(clouds,uv).r+texture2D(clouds,uv*3.).r*.34;
      float corona=exp(-abs(r-1.)*3.3)*(.2+1.35*flare*flare);
      vec3 color=skyColor+fire*corona;
      vec3 n=vec3(q,sqrt(max(0.,1.-r*r)));
      float light=max(0.,dot(n,normalize(vec3(-.75,.55,-.61))));
      float bands=texture2D(stone,vec2(n.x*.3+n.z*.2+.018*t,n.y*.79+n.x*.17)).r;
      vec3 dusk=vec3(.084,.026,.132)+skyColor*.16+fire*((.3+bands)*light+.13*pow(min(r,1.),6.));
      color=mix(dusk,color,smoothstep(.988,1.012,r));
      color+=vec3(1.,.94,.63)*exp(-abs(r-1.)*74.)*(.49+flare);
      vec2 orbit=mat2(.949,.315,-.315,.949)*q;
      float belt=length(orbit*vec2(1.,4.83));
      float dust=texture2D(clouds,vec2(belt*1.86,.08*t)).r;
      float arcs=smoothstep(1.39,1.65,belt)*(1.-smoothstep(1.82,2.24,belt));
      arcs*=.15+.54*dust+.16*cos(belt*71.);
      arcs+=.74*exp(-125.*abs(belt-1.32))+.5*exp(-96.*abs(belt-2.33));
      color+=arcs*(fire+.24)*max(step(orbit.y,0.),smoothstep(.99,1.01,r));
      return color;
    }
    void main(){
      vec2 screen=v-.5;
      screen.y+=screen.x*min(ratio,3.)*roll*.32;
      screen.x-=screen.y*roll*.55;
      vec3 c=vista(horizon.x,screen);
      if(horizon.z>0.)c=mix(c,vista(horizon.y,screen),horizon.z);
      vec2 air=vec2(screen.x*ratio,screen.y);
      float lamp=.74*sin(road*.024+drift);
      vec2 q=air+vec2(-lamp,-.32-.17*sin(t*.27));
      float glowSun=1./(1.+dot(q,q)*9.);
      float shafts=texture2D(clouds,vec2((air.x-lamp)/(.92-air.y)*.31-t*.032,.04*t)).r;
      float vapor=texture2D(clouds,air*vec2(.46,.92)+vec2(-road*.008,-t*.013)).r;
      float fog=smoothstep(.22,.73,vapor)*(.11+.13*sin(air.y*7.+t*.38));
      c=mix(c*(.88+.1*sin(t*.23)),mist,.055+max(.0,fog));
      c+=(.18+.2*shafts)*glowSun*sun*mix(.36,1.3,vapor);
      c+=sun*crossing*.24;
      vec2 p=(v-anchor)*vec2(ratio,1.);
      float d=dot(p,p);
      float glow=1./(1.+d*6.);
      c=mix(c,c.b*dye,.045+.12*power);
      c+=glow*(.064+.072*beat+.17*burst)*mix(dye,vec3(1.,.62,.3),gain*.85);
      // Champagne light diffuses around the animal, punctuated by a gold wave.
      float aura=exp(-dot(p*vec2(1.35,3.8),p*vec2(1.35,3.8))*2.7);
      c+=gain*aura*vec3(.3,.185,.085)*(.74+.44*power+.88*burst);
      float curtain=texture2D(clouds,vec2(air.x*.43-.021*t+air.y*.14,.016*t)).r;
      float ray=texture2D(clouds,vec2(1.7*air.x+.19*air.y-.095*t,.013*t)).r;
      float y=air.y-.61+.57*curtain;
      c+=mix(sun,vec3(.3,1.,.84),.38)*(.18+.25*ray)*exp(-15.*abs(y))*(.34+shafts);
      // Thin curtains of polar light and converging shafts of sunlight
      // are evaluated at the full output resolution, above the painted sky.
      float polarLight=zoneWeight(1.)+zoneWeight(3.)+zoneWeight(7.);
      float sea=zoneWeight(4.)+zoneWeight(8.);
      float eclipse=zoneWeight(10.);
      float orbit=zoneWeight(2.)+zoneWeight(3.)+eclipse;
      if(orbit>0.) c=mix(c,transit(c,air,eclipse),orbit);
      if(sea>0.){
        // Intersect two refracted wave fields on the underside of the ocean.
        vec2 surface=vec2(air.x,1.)/(1.11-air.y);
        vec2 ripples=surface*vec2(.82,1.35)+.24*vec2(curtain,vapor);
        float a=texture2D(clouds,ripples+.041*t).r;
        float b=texture2D(clouds,ripples.yx*1.4-.052*t).r;
        float web=exp(-28.*abs(a-b))+.57*exp(-36.*abs(a+b-1.));
        c+=sea*vec3(.18,.71,.76)*web*smoothstep(.07,.53,air.y)*(.25+.78*shafts);
      }
      float az=air.x+.21*sin(drift)+.13*air.y;
      float folds=.22+.091*sin(az*5.+.38*t)+.044*sin(11.*az+1.7*curtain-.5*t);
      float dy=air.y-folds;
      float threads=texture2D(clouds,vec2(3.2*az+.26*curtain,.066*t)).r;
      vec3 aurora=mix(vec3(.04,.88,.77),vec3(.59,.19,1.),smoothstep(-.02,.16,dy));
      c+=aurora*(.12+.82*polarLight)*smoothstep(-.04,.013,dy)*exp(-8.*max(dy,0.))*(.22+1.55*threads*threads);
      float beam=texture2D(clouds,vec2(.89*(air.x-.21)/(.94-air.y)+.02*t,t*.031)).r;
      c+=mix(sun,vec3(.21,.93,1.),sea)*(.15+.71*sea)*pow(beam,3.)*smoothstep(-.35,.46,air.y);
      if(echo>0.){
        float band=length(p)-.12-echo*.97;
        float pulse=sin(3.14159*echo)*exp(-10.*abs(band));
        c+=mix(sun,dye,.35)*pulse*(.16+.48*pow(vapor,2.)+.15*sin(142.*band));
      }
      // A pair of distant shooting stars cross the sky at different rates.
      vec2 space=(v-.5)*vec2(ratio,1.);
      for(int i=0;i<2;i++){
        float j=float(i);
        float q=fract(t*(.091+j*.042)+.36*j);
        vec2 star=vec2((.65+j*.13-2.4*q)*ratio,.53-.99*q+j*.08);
        vec2 delta=space-star;
        float axis=abs(delta.y-delta.x*.4125/ratio);
        float tail=exp(-axis*420.-max(0.,delta.x)*5.-max(0.,-delta.x)*240.);
        c+=mix(dye,vec3(1.,.95,.85),.56)*(.55*tail+.005/(.004+length(delta)))*(1.-smoothstep(.43,.65,q));
      }
      c*=.58+.33*smoothstep(.0,.35,v.y);
      gl_FragColor=vec4(c,1.);
    }`,
};

export const leviathan = {
  vertexShader:
    common +
    /* glsl */ `
    attribute float _inlay, _flipper, _jaw;
    uniform float gape, stroke, kick, blink;
    varying float kind;
    varying vec3 P,N,E;
    void main(){
      P=position;
      vec3 p=P, n=normal;
      kind=_inlay;
      float a=gape*_jaw*(1.-smoothstep(-3.03,-2.55,P.x));
      mat2 hinge=mat2(cos(a),sin(a),-sin(a),cos(a));
      vec2 pivot=vec2(-2.55,-.13);
      p.xy=hinge*(p.xy-pivot)+pivot;
      n.xy=hinge*n.xy;
      if(abs(kind-5.)<.1 && abs(p.x+2.4)<.1 && p.y<0.)
        p.y=mix(p.y,-.21,blink*.92);
      float span=max(0.,abs(p.z)-.92);
      float flap=_flipper*span;
      float s=clamp((p.x+.85)*.19,0.,1.)*(1.-_flipper);
      // Roll the flukes about the spine; rotate their normals with them.
      float roll=smoothstep(2.85,4.0,p.x)*(.48*sin(t*.82)-.35)*(1.-_flipper);
      mat2 twist=mat2(cos(roll),sin(roll),-sin(roll),cos(roll));
      p.yz=twist*(p.yz-vec2(.16,0.))+vec2(.16,0.);
      n.yz=twist*n.yz;
      float wave=1.43*t-.74*p.x+kick;
      float strength=1.11+.25*power+.54*stroke;
      float reach=1.15*t-.32*p.x+.65*kick;
      float sweep=.24+(.36+.15*stroke)*sin(reach);
      p.y+=strength*s*s*sin(wave)+flap*sweep;
      p.z+=(.34+.25*stroke)*s*s*sin(.76*t-p.x*.42);
      n.x-=n.y*(strength*s*(.38*sin(wave)-.74*s*cos(wave))-.32*flap*(.36+.15*stroke)*cos(reach));
      n.z-=n.y*sign(p.z)*_flipper*sweep;
      vec4 mv=modelViewMatrix*vec4(p,1.);
      E=-mv.xyz; N=normalMatrix*n;
      gl_Position=projectionMatrix*mv;
    }`,
  fragmentShader:
    common +
    /* glsl */ `
    varying float kind;
    varying vec3 P,N,E;
    float hash(vec2 p){
      vec3 q=fract(vec3(p.xyx)*vec3(.1031,.11369,.13787));
      q+=dot(q,q.yzx+19.19);
      return fract((q.x+q.y)*q.z);
    }
    void main(){
      vec3 n=normalize(N), e=normalize(E);
      if(dot(n,e)<0.) n=-n;
      if(kind>6.5){
        vec3 c=vec3(.065,.012,.069)+dye*.065;
        if(kind>7.5){
          float comb=pow(.5+.5*sin(125.*P.x-6.*P.y),2.);
          c+=mix(vec3(.97,.59,.19),dye,.32)*(.18+.52*comb)*(.8+.2*sin(P.x*5.+t*3.))*smoothstep(-4.3,-3.77,P.x);
        }else c+=vec3(.14,.028,.063)*max(0.,n.y);
        gl_FragColor=vec4(c,1.);
        return;
      }
      vec2 uv=vec2(P.x+.31*P.z,P.y+.34*abs(P.z)+.14*sin(P.x*1.8));
      vec3 R=reflect(-e,n);
      vec3 reflection=texture2D(sky,R.xy*.47+.5).rgb;
      float light=clamp(dot(n,normalize(vec3(-.35,.83,.22))),0.,1.);
      float rim=pow(1.-max(dot(n,e),0.),2.7);
      float gleam=pow(max(0.,dot(R,normalize(vec3(-.46,.75,.53)))),17.);
      float band=sin(P.x*2.3-t*2.35+P.y*3.1+sin(P.z*3.));
      vec3 cold=vec3(.12,.87,1.);
      vec3 gold=vec3(1.,.66,.25);
      float crest=pow(.5+.5*sin(1.33*P.x-3.65*t+P.y+.52*P.z),6.);
      float flare=gain*(.55+power*.44+.95*burst+.75*crest);
      vec3 c;
      if(kind<.5||kind>5.5){
        float marble=texture2D(stone,uv*vec2(.19,.33)).r;
        float crystal=texture2D(stone,uv*.63+vec2(t*.012,0.)).g;
        float vein=smoothstep(.16,.53,.69-marble)*(.28+crystal);
        float caustic=pow(.5+.5*sin(uv.y*18.+3.*sin(uv.x*3.+t)+marble*11.+t),7.);
        vec3 base=mix(vec3(.008,.038,.135),vec3(.025,.21,.38),light);
        if(kind>5.5) base=mix(base,dye,.2);
        float belly=smoothstep(.14,.83,-P.y)*(1.-step(.5,kind));
        base=mix(base,vec3(.52,.76,.9),belly*.77);
        c=base*(1.24-.82*marble)+reflection*(.14+light*.29);
        c+=(.17+.54*light)*dye*(.21+.31*vein+.13*caustic);
        c+=mix(cold,dye,.63)*(vein*(.76+.65*beat)+caustic*.15)*(.74+.37*band);
        c+=gold*pow(vein,2.)*.5;
        c+=smoothstep(.3,.8,light)*vec3(.18,.42,.63)*pow(crystal,3.);
        vec2 cell=uv*21.;
        float h=hash(floor(cell));
        float star=max(0.,1.-length(fract(cell)-.5)*4.);
        c+=step(.86,h)*star*(.8+.7*sin(t*2.+h*212.))*vec3(.9,1.,1.);
        c+=gleam*vec3(.82,1.,1.);
        c+=pow(max(0.,band),12.)*dye*(.14+.43*burst);
      } else if(kind<1.5){
        c=gold*(.41+.48*light+.58*abs(sin(R.y*6.)))+reflection*.32+gleam;
      } else if(kind<2.5){
        c=mix(cold,dye,.62)*(1.12+.45*band+.5*beat)+.23;
      } else if(kind<3.5){
        c=vec3(.006,.012,.033)+.22*reflection;
      } else if(kind<4.5){
        c=mix(vec3(.068,.117,.21),vec3(.93,.98,1.),.3+.24*n.y)+.26*reflection;
      } else {
        c=vec3(1.,.91,.45)+.58*light;
      }
      if(kind<.5||kind>5.5) c+=rim*(.26+mix(cold,dye,.45))*(.69+.4*power+.35*beat);
      // Preserve the original caustic detail: mother-of-pearl skin with lagoon
      // blue in its shadows, so a rise reads warm yet never like a falling blue whale.
      if(kind<.5||kind>5.5||abs(kind-4.)<.5) {
        float luma=dot(c,vec3(.24,.54,.22));
        vec3 pearl=mix(vec3(.045,.085,.25),vec3(.3,.145,.12),light)+vec3(1.22,.79,.56)*luma;
        float sheen=.5+.5*sin(5.*rim+1.1*P.x+2.4*n.y+.5*t);
        pearl+=(.06+.2*luma)*mix(vec3(.75,.16,.2),vec3(-.12,.28,.9),sheen);
        pearl+=vec3(.36,.27,.24)*pow(max(0.,luma-.29),1.7);
        pearl+=rim*vec3(.1,.27,.52)+vec3(.5,.28,.14)*crest*luma;
        pearl+=vec3(1.,.9,.8)*gleam+.23*max(0.,luma-.72);
        c=mix(c,pearl,.94*gain);
      }else if(kind<2.5) {
        vec3 alloy=vec3(1.,.53,.13)*(.78+.3*light+.36*abs(sin(R.y*6.)));
        c=mix(c,alloy,gain)+vec3(.72,.34,.09)*flare;
      }
      vec3 eyeDelta=vec3(P.x+2.4,P.y+.21,abs(P.z)-1.24);
      float iris=dot(eyeDelta,eyeDelta);
      c+=gold*(.03+.019*beat+.038*flare)/(.045+iris);
      c-=.58*max(c-.78,vec3(0.));
      gl_FragColor=vec4(c,1.);
    }`,
};

// Exhaled droplets arc from the blowhole and get swept back in the wake.
export const plume = {
  vertexShader: /* glsl */ `
    uniform float t, breath, size;
    varying float fade;
    void main(){
      float age=fract(position.y+t*.73);
      float angle=position.x*6.283185;
      float spread=age*(.28+.76*position.z);
      vec3 p=vec3(-1.96+age*age*2.4+spread*cos(angle),
        1.08+age*(3.4+1.3*position.z-2.1*age),spread*sin(angle));
      vec4 mv=modelViewMatrix*vec4(p,1.);
      fade=breath*(1.-age)*(.44+.56*position.z);
      gl_Position=projectionMatrix*mv;
      gl_PointSize=clamp((.038+.12*position.x)*size/max(1.,-mv.z),1.,26.);
    }`,
  fragmentShader: /* glsl */ `
    varying float fade;
    uniform vec3 dye, sun;
    void main(){
      float r=length(gl_PointCoord-.5)*2.;
      float light=pow(max(0.,1.-r),3.)+.32*max(0.,1.-9.*abs(r-.62));
      gl_FragColor=vec4((.54+.52*sun+.76*dye)*light*fade,1.);
    }`,
};

// Rotating graduated scales, star points and a travelling flare on an astrolabe.
export const dial = {
  vertexShader: `varying vec2 v;
    varying float reach;
    void main(){v=(uv-.5)*2.; reach=length(modelViewMatrix[3].xyz);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
  fragmentShader:
    common +
    /* glsl */ `
    varying vec2 v;
    varying float reach;
    float trace(float d,float w){return 1.-smoothstep(w,w+max(.001,fwidth(d)),abs(d));}
    void main(){
      float r=length(v), a=atan(v.y,v.x);
      float b=a+.074*t, h=a-.11*t;
      float f=trace(r-.72,.0015)+trace(r-.741,.0008)+trace(r-.843,.001);
      float teeth=step(.758,r)*step(r,.779+.035*step(.94,cos(24.*b)));
      f+=teeth*trace(sin(96.*b),.07);
      f+=trace(r-.62,.001)*smoothstep(-.3,.1,cos(6.*h));
      float gems=abs(r-.844)+abs(sin(12.*h))*.064;
      f+=trace(gems,.018);
      vec3 gold=vec3(1.,.73,.39);
      vec3 col=gold*f*(.39+.24*sin(b*3.));
      col+=.14*dye/(1.+180.*abs(r-.72));
      float arc=pow(.5+.5*cos(2.*a-t*.84),22.);
      col+=(dye+.48)*arc*(1.+beat)/ (1.+280.*abs(r-.72));
      col+=gold*.24/(1.+800.*gems*gems);
      // A spinning rosette opens into a halo as the whale passes the rim.
      float lobes=.5+.5*cos(12.*h+.26*sin(t));
      float iris=r-.56-.14*lobes-.21*crossing;
      col+=(sun+.17)*(.13+.38*crossing)*(trace(iris,.0016)+.39*exp(-72.*abs(iris)));
      col+=mix(dye,sun,.46)*crossing*pow(lobes,5.)*exp(-13.*abs(r-.75));
      // Arc plasma: advect the mineral noise outwards, with wind reversing on a fall.
      if(r>.36 && r<.995){
        float phase=a+.19*t*direction;
        float radial=abs(r-.72);
        vec2 flow=vec2(phase*1.27324,radial*1.65-.31*t);
        float ripple=texture2D(stone,flow*.5).g;
        float gas=texture2D(stone,flow+vec2(ripple*.12,-.11*t)).r;
        float stream=.5+.5*sin(phase*5.+1.8*sin(a*2.-t*.4));
        float tongues=max(0.,.85-gas)*(.17+.23*stream);
        float burn=1.-smoothstep(.0,.046+tongues,radial);
        col+=(dye+.15*gold)*burn*(.24+stream)*(.2+.6*power+.58*burst+.24*beat)*(1.-smoothstep(.87,.99,r));
        vec2 star=v-.72*vec2(cos(t*.42),sin(t*.42));
        float flare=.025/(.016+length(star));
        flare+=.003/(.003+abs(star.y)+.08*abs(star.x));
        col+=(dye+vec3(.6))*flare*(.67+.5*beat)*smoothstep(.36,.63,r)*(1.-smoothstep(.78,.99,r));
      }
      gl_FragColor=vec4(col*smoothstep(1.,5.,reach)*(1.-smoothstep(40.,83.,reach)),1.);
    }`,
};

// A single point cloud contains drifting embers, the spiral wake and ballistic bursts.
export const lights = {
  vertexShader:
    common +
    /* glsl */ `
    uniform float size, eventTime;
    varying vec3 tint;
    varying float ray;
    void main(){
      vec3 p=position;
      float seed=p.x, id=p.y, k=p.z;
      float a=seed*6.283185;
      float radius, alpha;
      vec3 gold=vec3(1.,.57,.13);
      tint=mix(gold,vec3(.3,.86,1.),step(.58,id));
      ray=step(.93,k);
      if(k<.46){
        p=vec3(48.*(fract(seed+road/48.)-.5),19.*(fract(id+direction*t*(.013+.026*k))-.5),38.*k-9.);
        p.x+=.45*sin(t+id*32.);
        radius=.16+.42*pow(id,6.);
        alpha=(.49+.42*sin(t*2.+seed*137.))*(1.-smoothstep(17.,23.,abs(p.x)));
      }else if(k<.83){
        float u=fract(seed+.1*t);
        float angle=u*8.+floor(id*3.)*2.094+t*.32;
        float rad=1.33+.62*u+(k-.64)*1.3;
        p=vec3(-3.8+u*12.,sin(angle)*rad+.76*sin(6.*u-t),cos(angle)*rad);
        alpha=sin(u*3.14159)*(.4+.58*beat);
        radius=.074+.19*pow(id,4.);
        tint=mix(dye,gold,step(.63,id));
      }else{
        float group=floor(id*3.);
        float age=eventTime-group*.27;
        float speed=1.35+(k-.83)*(11.+6.*power);
        vec3 origin=vec3((group-1.)*4.,1.35+1.44*sin(group*4.),-1.3);
        // Quantised directions leave a bright taper behind each firework.
        a=floor(seed*44.)*.14279966+group;
        float d=speed*(1.-exp(-1.8*max(age,0.)));
        p=origin+vec3(cos(a)*d,sin(a)*d-direction*age*age*1.7,sin(4.*a)*d*.33);
        alpha=step(0.,age)*(.28+.72*smoothstep(.83,.99,k))*(1.-smoothstep(.25,1.7,age));
        radius=.18+.39*fract(seed*13.);
        tint=mix(dye,gold,step(.96,k))+.15;
      }
      vec4 mv=modelViewMatrix*vec4(p,1.);
      gl_PointSize=clamp(size*radius/max(1.,-mv.z),1.,96.);
      gl_Position=projectionMatrix*mv;
      tint*=alpha*(.85+.63*power);
      if(alpha<.003) gl_Position=vec4(2.,2.,2.,1.);
    }`,
  fragmentShader: `
    varying vec3 tint;
    varying float ray;
    void main(){
      vec2 p=gl_PointCoord*2.-1.;
      float r=dot(p,p);
      float f=.17*exp(-4.*r)+1.58*exp(-70.*r)+ray*.62*exp(-104.*abs(p.x*p.y)-4.*r);
      gl_FragColor=vec4(tint*f,1.);
    }`,
};
