// Colours are authored in display space. A single pass at native DPR, no bloom buffers.
const common = /* glsl */ `
uniform float t, power, beat, burst, drift, ratio, direction;
uniform vec3 dye;
uniform vec2 anchor;
uniform sampler2D stone, sky;
`;

export const backdrop = {
  vertexShader: `varying vec2 v;
    void main(){ v=uv; gl_Position=vec4(position.xy,1.,1.); }`,
  fragmentShader:
    common +
    /* glsl */ `
    varying vec2 v;
    void main(){
      vec2 uv=(v-.5)*min(vec2(1.),vec2(ratio/2.45,2.45/ratio));
      uv.x*=.95;
      uv+=vec2(.5+.021*sin(drift),.5);
      vec3 c=texture2D(sky,uv).rgb;
      vec2 p=(v-anchor)*vec2(ratio,1.);
      float d=dot(p,p);
      float glow=1./(1.+d*6.);
      c=mix(c,c.b*dye,.07+.23*power);
      c+=glow*(.064+.072*beat+.17*burst)*dye;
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
    attribute float _inlay, _flipper;
    varying float kind;
    varying vec3 P,N,E;
    void main(){
      P=position;
      vec3 p=P, n=normal;
      kind=_inlay;
      float span=max(0.,abs(p.z)-.92);
      float flap=_flipper*span;
      float s=clamp((p.x+.85)*.19,0.,1.)*(1.-_flipper);
      // Roll the flukes about the spine; rotate their normals with them.
      float roll=smoothstep(2.85,4.0,p.x)*(.48*sin(t*.82)-.35)*(1.-_flipper);
      mat2 twist=mat2(cos(roll),sin(roll),-sin(roll),cos(roll));
      p.yz=twist*(p.yz-vec2(.16,0.))+vec2(.16,0.);
      n.yz=twist*n.yz;
      float wave=1.43*t-.74*p.x;
      p.y+=1.23*s*s*sin(wave)+flap*(.24+.36*sin(t*1.15-p.x*.32));
      p.z+=.34*s*s*sin(.76*t-p.x*.42);
      n.x-=n.y*(1.23*s*(.38*sin(wave)-.74*s*cos(wave))-.115*flap*cos(t*1.15-p.x*.32));
      n.z-=n.y*sign(p.z)*_flipper*(.24+.36*sin(t*1.15-p.x*.32));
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
      vec2 uv=vec2(P.x+.31*P.z,P.y+.34*abs(P.z)+.14*sin(P.x*1.8));
      vec3 R=reflect(-e,n);
      vec3 reflection=texture2D(sky,R.xy*.47+.5).rgb;
      float light=clamp(dot(n,normalize(vec3(-.35,.83,.22))),0.,1.);
      float rim=pow(1.-max(dot(n,e),0.),2.7);
      float gleam=pow(max(0.,dot(R,normalize(vec3(-.46,.75,.53)))),17.);
      float band=sin(P.x*2.3-t*2.35+P.y*3.1+sin(P.z*3.));
      vec3 cold=vec3(.12,.87,1.);
      vec3 gold=vec3(1.,.66,.25);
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
      vec3 eyeDelta=vec3(P.x+2.4,P.y+.21,abs(P.z)-1.24);
      float iris=dot(eyeDelta,eyeDelta);
      c+=gold*(.03+.019*beat)/(.045+iris);
      c-=.58*max(c-.78,vec3(0.));
      gl_FragColor=vec4(c,1.);
    }`,
};

// Rotating graduated scales, star points and a travelling flare on an astrolabe.
export const dial = {
  vertexShader: `varying vec2 v;
    void main(){v=(uv-.5)*2.; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
  fragmentShader:
    common +
    /* glsl */ `
    varying vec2 v;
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
      gl_FragColor=vec4(col,1.);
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
        p=vec3(28.*(seed-.5),12.*(fract(id+direction*t*(.013+.026*k))-.5),20.*k-5.);
        p.x+=.45*sin(t+id*32.);
        radius=.16+.42*pow(id,6.);
        alpha=.49+.42*sin(t*2.+seed*137.);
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
