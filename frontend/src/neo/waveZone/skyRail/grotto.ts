import { karst } from "./karst";
import * as THREE from "three";
import { caveExit, caveMouth, diveIn, diveOut, enclosure, floorDepth, lakeDepth, ocean, trench, hall, throat, geode, grove, randomStream, sheet, smooth, station, type DepthKit } from "./depthKit";

const stone = `
uniform highp sampler2DArray rocks;
vec3 basalt(vec3 w,vec3 n,float s,float shell){
  // Project the packed cliff and limestone normals on the dominant faces.
  vec3 f=abs(n); f*=f; f*=f; f/=max(.001,f.x+f.y+f.z);
  // Non-periodic domain warping and a slower erosion field avoid
  // repeating a single photograph across an entire undersea cliff.
  vec2 domain=vec2(w.x-.73*w.y,w.z+.31*w.x+.42*w.y);
  vec3 patchNoise=texture(noiseMap,domain*.0023).rgb;
  vec3 warp=texture(noiseMap,domain*.009+patchNoise.rg*.04).rgb-.5;
  vec3 p=w*.079+warp*.055+patchNoise*.23;
  vec4 a=texture(rocks,vec3(p.zy,0.)), b=texture(rocks,vec3(p.xz,2.)), c=texture(rocks,vec3(p.xy,0.));
  vec4 rock=a*f.x+b*f.y+c*f.z;
  vec3 bump=vec3(0.,a.y-.5,a.x-.5)*f.x+vec3(b.x-.5,0.,b.y-.5)*f.y+vec3(c.xy-.5,0.)*f.z;
  vec2 q=vec2(w.x+w.z*.41,w.y+w.z*.76);
  vec3 fine=texture(rocks,vec3(q*.52+warp.gb*.04,1.)).xyz;
  vec4 folds=texture(rocks,vec3((q*.042+warp.rg*.052)*rot(.88),1.));
  float split=smoothstep(.31,.68,patchNoise.g*.66+(warp.g+.5)*.34);
  rock=mix(rock,folds,split*.76);
  bump+=vec3(folds.xy-.5,0.)*split*.66;
  vec3 cell=texture(noiseMap,q*.008).rgb;
  float strata=w.y*.67+7.9*cell.g+2.1*cell.r+.041*w.z+.035*w.x;
  float ridge=.5+.5*cos(strata*2.2+fine.b*.95);
  n=normalize(n+bump*1.64+.36*vec3(fine.x-.5,fine.y-.5,.0));
  vec3 v=normalize(eye-w);
  float nearDetail=1.-smoothstep(15.,52.,length(w-eye));
  vec4 fissure=texture(rocks,vec3(q*.237+cell.rg*.023,0.));
  float pore=dot(fissure.zw,vec2(.67,.33));
  n=normalize(n+nearDetail*.86*vec3(fissure.xy-.5,.0));
  float nl=sat(.41+.59*dot(n,normalize(vec3(.46,1.,.17))));
  float rim=pow(1.-abs(dot(n,v)),3.);
  float ao=.22+.78*smoothstep(.04,.76,rock.w*.6+rock.z*.68);
  float grain=(.24+rock.z*1.25)*(.52+fine.b)*ao*mix(.81+pore*.69,.43+1.24*pore,nearDetail);
  float depth=smoothstep(32.,147.,-w.y);
  float algae=smoothstep(.35,.72,cell.g+warp.b*.31+n.y*.094);
  vec3 sea=mix(vec3(.024,.051,.104),vec3(.084,.145,.162),patchNoise.r);
  vec3 colonized=mix(vec3(.091,.19,.069),vec3(.25,.094,.047),split);
  sea=mix(sea,colonized,algae*(1.-depth)*.87);
  sea*=.18+nl*1.16;
  float sand=smoothstep(.58,.92,n.y+warp.g*.37)*shell*(1.-depth);
  vec2 rippleUv=w.xz+warp.xy*.28;
  float ripple=dot(rippleUv,vec2(.53,1.31))+cell.r*4.5+patchNoise.r*19.;
  float beds=.5+.5*sin(7.25*ripple+warp.b*1.8);
  float grit=texture(rocks,vec3(w.xz*.66,2.)).z;
  vec3 shoal=mix(vec3(.24,.33,.28),vec3(.56,.56,.36),cell.r)*(.71+.17*beds+.45*grit);
  float wave=caustic(w)*(1.-depth*.96)*(.28+nl*.95);
  float shadow=.29+.74*smoothstep(.12,.84,patchNoise.r+warp.g*.25);
  sea=sea*grain*(1.-sand)+shoal*sand;
  sea*=(.53+1.14*wave)*shadow;
  // Soft occlusion in the cracks, and a fine forward-scattering rim
  // on the faces that receive light from the surface.
  float crease=smoothstep(.17,.74,rock.w*.64+pore*.36);
  sea*=mix(.52,1.12,crease)*(1.-.21*algae*(1.-nl));
  sea+=vec3(.031,.14,.17)*pow(sat(dot(v,reflect(-normalize(vec3(.41,1.,.17)),n))),62.)*nl;
  sea*=mix(vec3(1.),vec3(.25,.51,.79),depth);
  // Scattered bioluminescent colonies cling to crevices below the photic zone.
  float polyps=smoothstep(.68,.82,cell.b+warp.g*.24)*smoothstep(.56,.73,fine.b);
  sea+=vec3(.014,.83,.81)*depth*polyps*(.53+.43*cos(s*.21+w.y*.16));
  sea+=vec3(.016,.13,.24)*depth*(rim*.31+shine(n,w)*.61)*shadow;
  vec3 radiance=lamp(s);
  float fault=abs(sin(strata+cell.b*2.1+.9*rock.z));
  float crack=(1.-smoothstep(.026,.136,fault))*smoothstep(.51,.77,cell.r);
  float slick=smoothstep(.27,.74,cell.g+.27*fissure.w);
  float wet=shine(n,w)*(.39+1.48*slick)+(.09+.21*slick)*rim;
  float hallLight=smoothstep(16293.,16410.,s)*(1.-smoothstep(16770.,16870.,s));
  float garden=smoothstep(17020.,17140.,s)*(1.-smoothstep(17288.,17454.,s));
  float frost=smoothstep(.48,.8,cell.g+.16*rock.w);
  vec3 marble=mix(vec3(.036,.034,.082),vec3(.128,.166,.21),frost)*(.68+.42*ridge);
  vec3 local=mix(vec3(.34,.58,1.),radiance,.69);
  vec3 caveStone=marble*(.16+nl*.61)+local*(.014+.25*nl*cell.r*cell.r+wet*.55);
  float source=pow(.5+.5*cos(s*.086+.1*w.y+.24*cell.r),5.);
  caveStone*=.33+source*1.2;
  caveStone+=radiance*source*(.27+wet)*(.26+nl);
  // Wet mineral shelves below the skylights, moss along the low garden banks.
  float reflected=pow(1.-sat(abs(dot(v,n))),4.);
  vec3 sky=vec3(.38,.91,.94)*pow(sat(n.y*.7+.43),2.)*(.26+1.26*source);
  vec3 emerald=vec3(.012,.57,.46)*(.12+reflected*.32)*(1.-smoothstep(-93.,-55.,w.y));
  caveStone=mix(caveStone,marble*.25+sky*.35+emerald*.29+wet*vec3(.083,.23,.28),hallLight);
  float moss=smoothstep(.18,.78,cell.g+n.y*.42+.17*rock.w);
  caveStone=mix(caveStone,vec3(.025,.24,.082)*(.44+nl+source)+wet*.24,garden*moss);
  if(hallLight>0.){
    for(int i=0;i<3;i++){
      vec3 ray=skylight[i]-w;
      float falloff=1./(1.+.00027*dot(ray,ray));
      float nl=sat(dot(n,normalize(ray)));
      float pool=length(shaftOffset(w,skylight[i]));
      caveStone+=vec3(.61,.93,1.)*hallLight*falloff*(.32*nl+.18*wet+1.64*exp(-.002*pool*pool));
    }
  }
  float sparkle=pow(sat(fine.r+.26*cell.b),18.)*frost;
  vec3 veins=radiance*(crack*(.31+.93*source)+sparkle*2.4+.018*frost);
  float vault=smoothstep(-42.,12.,s-${caveMouth.toFixed(2)})*(1.-smoothstep(-26.,13.,s-${caveExit.toFixed(2)}));
  float opening=exp(-.042*abs(s-${caveMouth.toFixed(2)}))+exp(-.053*abs(s-${caveExit.toFixed(2)}));
  vec3 light=mix(radiance,vec3(.12,.78,1.),step(s,16200.));
  return mix(sea,caveStone*grain,vault)+veins*vault+vec3(.016,.086,.12)*rim
      +light*opening*(.16+wet+nl*.24)*grain;
}
`;
const TAU = 2*Math.PI;
const width = (s:number) => {
  const rock=33+6*Math.cos(s*.043)+5*Math.sin(s*.018);
  return rock + (16-rock)*throat(s)+141*ocean(s)+82*trench(s)+117*hall(s)+29*grove(s);
};
const roof = (s:number) => {
  const h=36+8*Math.cos(s*.056)+5*Math.sin(s*.034);
  return h+(17-h)*throat(s)+102*hall(s)+34*grove(s);
};
const ledge = (s:number,x:number)=>-floorDepth(s)+.012*x*x/(1+Math.abs(x*x)*.0008)
  +1.6*Math.sin(s*.12+x*.22)+.6*Math.sin(s*.39-x*.5);
export function grotto(kit:DepthKit){
  const {mobile}=kit, rnd=randomStream(33791);
  const walls=kit.material(`in float along; out vec3 wp,wn;out float ss;
    void main(){wp=position;wn=normal;ss=along;gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}`,
    `in vec3 wp,wn;in float ss;${stone}
    void main(){
      vec3 n=normalize(wn);if(dot(n,eye-wp)<0.) n=-n;
      vec3 c=basalt(wp,n,ss,1.);
      o=vec4(c,1.);
    }`);
  karst(kit,walls);
  const pool=kit.material(`out vec3 w;void main(){w=position;gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}`,
    `in vec3 w;void main(){
      vec3 v=normalize(eye-w);
      vec3 a=texture(noiseMap,w.xz*.046+clock*vec2(.007,-.012)).rgb;
      vec2 b=texture(noiseMap,w.xz*.16+a.rg*.043-clock*.009).rg;
      vec3 n=normalize(vec3((a.r+b.r-1.)*.24,1.,(a.g+b.g-1.)*.24));
      vec3 r=reflect(-v,n);
      vec2 q=w.xz+r.xz*(22./max(.08,r.y));
      float gleam=texture(noiseMap,q*.006).b;
      float glitter=smoothstep(.55,.91,gleam);
      float lake=smoothstep(16285.,16405.,passage)*(1.-smoothstep(16757.,16888.,passage));
      vec3 water=mix(vec3(.001,.031,.061),lamp(passage)*(.12+glitter*.95),pow(1.-sat(n.y*v.y),2.));
      float sheen=pow(sat(dot(r,normalize(vec3(.23,.84,-.27)))),18.);
      float pools=texture(noiseMap,w.xz*.003+a.rg*.027).r;
      vec3 lagoon=mix(vec3(.002,.058,.109),vec3(.007,.19,.16),smoothstep(.27,.72,pools));
      lagoon+=vec3(.24,.82,.87)*(glitter*.14+sheen*1.41+caustic(w)*.044);
      if(lake>.001){
        for(int i=0;i<3;i++){
          vec2 offset=shaftOffset(w,skylight[i]);
          float glint=pow(sat(dot(r,normalize(skylight[i]-w))),135.);
          lagoon+=vec3(.46,.96,1.)*(glint*2.6+exp(-dot(offset,offset)*.0018)*(.77+glitter));
        }
      }
      water=mix(water,lagoon,lake);
      // Alpha tags the lake for the reflection pass, no second world render.
      o=vec4(water+vec3(.025,.39,.36)*caustic(w)*.052,.5);
    }`);
  // A swept, corrugated vault rises clear of the sea before the first arch.
  for(let start=diveIn-200;start<diveOut+170;start+=100){
    const rows=mobile?52:98, cols=mobile?76:144;
    const along:number[]=[];
    const frames=Array.from({length:rows+1},(_,i)=>station(start+i*100/rows));
    const hull=sheet(cols,rows,(u,v)=>{
      const s=start+v*100, f=frames[Math.round(v*rows)],a=TAU*u;
      const t=Math.sin(a), w=width(s);
      const rough=1.7*Math.sin(s*.23+a*11)+1.2*Math.sin(s*.38-a*17)+.82*Math.cos(s*.64+a*23);
      const spur=5*Math.sin(.062*s+3*a)+3.1*Math.cos(.073*s-5*a)+2.8*Math.cos(8*a+.031*s);
      const beach=1-enclosure(s);
      const relief=beach*(spur+2.4*Math.sin(s*.28+19*a)*Math.cos(s*.054-a*4));
      const open=ocean(s)+trench(s)+hall(s);
      const canyon=throat(s);
      const bias=Math.sin(s*.021)*.18 + open*.13*Math.sin(s*.038);
      const side=Math.cos(a);
      const x=(w*(1+bias*Math.sign(side))+(rough+.88*relief)*(1.1+open*1.52-canyon*.62))*side
        *(1+1.74*Math.max(0,t)*(1-enclosure(s))*(1-open));
      const top=roof(s)+rough*(1.1+open*1.82-canyon*.49)+(116+115*trench(s))*(1-enclosure(s));
      const y=t<0 ? -t*ledge(s,x)+beach*Math.min(1,Math.abs(x)/39)*spur : t*top;
      const coast=beach*Math.max(0,Math.abs(x)-12)*.095;
      const setback=coast*(Math.sin(y*.133+s*.061)+.47*Math.cos(y*.37-s*.19)+.36*Math.sin(y*.72+s*.37));
      along.push(s);
      const edge=1-smooth(s,diveIn,diveIn+112)+smooth(s,diveOut-96,diveOut);
      return f.at(x+setback+x*edge*1.45,y-edge*Math.max(0,1+t)*17).toArray();
    });
    hull.setAttribute("along",new THREE.Float32BufferAttribute(along,1));
    kit.add("mineral vault",hull,walls,start,start+100);
    if(start+100>caveMouth && start<caveExit){
      const water=sheet(16,rows,(u,v)=>{
        const f=frames[Math.round(v*rows)];
        const s=start+100*v;
        const sink=(1-enclosure(s))*88;
        return f.at((u-.5)*(width(s)*2.7),-lakeDepth(s,f.p.y)-sink).toArray();
      });
      kit.add("underground river",water,pool,start,start+100);
    }
  }
  const fragment=`${stone}
    void main(){
      vec3 n=normalize(wn);if(dot(n,eye-wp)<0.) n=-n;
      vec3 col=basalt(wp,n,stationS,0.)*tint;
      o=vec4(col,1.);
    }`;
  const rocks=kit.batch("reef outcrops",new THREE.IcosahedronGeometry(1,mobile?1:3),`
    vec3 p=position;
    p*=.92+.115*sin(p.y*8.+extent.w*18.)+.11*cos(p.z*7.+p.x*3.);
    p.x+=.14*p.y;place(p,normalize(p+normal));`,fragment);
  // Broken ledges and weathered scree only on selected faces.
  for(let i=0;i<142;i++){
    const s=14610+rnd()*1440, sign=Math.sin(s*.033)>.1?1:-1;
    const f=station(s), shelf=width(s)*(.53+.31*rnd());
    const extent=4+rnd()*14;
    for(let j=0;j<(mobile?8:15);j++){
      const size=extent*(.08+.85*rnd()**2);
      const x=sign*Math.max(12+size,shelf+(rnd()-.5)*23);
      const y=ledge(s,x)+rnd()*extent*.34;
      const p=f.at(x,y);p.x+=f.x.z*(rnd()-.5)*18;p.z-=f.x.x*(rnd()-.5)*18;
      const shade=.46+.54*rnd();
      rocks.put(s,p,TAU*rnd(),size,size*(.19+rnd()*.77),size*.79,[shade,.81,.91],rnd());
    }
  }
  // A sheer fault on the left of the dive. Terraces emerge at different
  // depths and break into a talus pile. Keep the opposite side open.
  for(let i=0;i<168;i++){
    const s=15501+rnd()*219, f=station(s);
    const r=3.2+rnd()*10;
    const x=-(17+r+11*rnd()), y=-8+rnd()*19;
    const size=3+rnd()*15;
    rocks.put(s,f.at(x,y),f.angle+rnd()*.26,r,size,r*1.26,[.67,.91,1.18],rnd());
    if(i%4===0)rocks.put(s,f.at(x*.89,y-size*.61),f.angle,r*.83,size*.21,r,[.42,.86,.79],rnd());
  }
  const drip=sheet(mobile?9:15,mobile?12:22,(u,v)=>{
    const a=TAU*u;
    const r=(.018+.58*Math.pow(1-v,.81)+.42*Math.exp(-v*10))*(1+.12*Math.cos(a*7)+.04*Math.sin(45*v+a*2));
    return [r*Math.cos(a)+.12*v*v,v,r*Math.sin(a)];
  });
  const calcite=kit.batch("flowstone",drip,`
    vec3 p=position;p.z+=.18*sin(extent.w*11.)*p.y*p.y;
    p.xz*=1.+.076*sin(p.y*53.+extent.w*21.);
    place(p,normal);`,fragment);
  const quartz=kit.batch("prism colonies",sheet(6,6,(u,v)=>{
    const a=u*TAU, r=v===1 ? .003 : .94+.11*Math.cos(v*3);
    return [Math.cos(a)*r,v+Math.cos(a)*.024,Math.sin(a)*r];
  }).toNonIndexed(),`
    vec3 p=position;p.x+=sin(extent.w*68.)*p.y*3.7;place(p,normal);`,
    `void main(){
      vec3 n=normalize(cross(dFdx(wp),dFdy(wp))),v=normalize(eye-wp);
      float rim=pow(1.-abs(dot(n,v)),2.);
      float facets=.16+.55*abs(dot(n,normalize(vec3(.69,.48,.17))));
      vec2 q=vec2(wp.x+wp.z*.61,wp.y+wp.z*.16);
      float band=texture(noiseMap,q*.015+seed).g;
      float frost=texture(noiseMap,q*.28+seed).b;
      float interior=texture(noiseMap,q*.06+n.xy*.036+v.xz*.028).a;
      float veins=pow(.5+.5*cos(78.*tex.y+band*24.+tex.x*24.),10.);
      float edge=abs(fract(tex.x*6.+.5)-.5);
      float bevel=1.-smoothstep(.004,.042,edge);
      float tip=smoothstep(.77,.88,tex.y);
      float pulse=.86+.18*cos(clock*.86+stationS*.065);
      vec3 c=tint*(.48+band*.82)*(facets*(.12+band*.52+tip*2.7)+rim*.86+veins*.18+bevel*.88+.74*pow(1.-tex.y,2.))*pulse;
      c+=vec3(.49,.74,1.)*(tip*rim+shine(n,wp)*1.8+bevel*band*.31);
      c*=.41+.49*frost+interior*.52;
      c+=vec3(.04,.31,.54)*(frost*rim+pow(interior,4.)*1.5);
      o=vec4(c,1.);
    }`);
  for(let s=diveIn-80;s<diveOut+80;s+=mobile?3.1:1.95){
    const f=station(s), c=enclosure(s);
    for(const sign of [-1,1]){
      if(ocean(s)+trench(s)+hall(s)>rnd() || throat(s)>.55) continue;
      const x=sign*(19+13*rnd()), h=3+rnd()*7;
      rocks.put(s,f.at(x,ledge(s,x)-1),rnd()*TAU,4+rnd()*5,h,4+rnd()*5,[.8,.91,1],rnd());
      if(c<.06 || grove(s)>.54)continue;
      // Travertine curtains descend in clustered ranks. The tips leave
      // a clear cylinder around the swept glass and all three carriages.
      const span=width(s);
      const ceiling=roof(s);
      for(let j=0;j<2+2*Math.cos(s*.077);j++){
        const x=sign*rnd()*span*.88, y=ceiling*Math.sqrt(1-(x/span)**2);
        const length=Math.max(2,y-(Math.abs(x)<14?13:2))*rnd()+5;
        const r=1+rnd()*2.1;
        calcite.put(s,f.at(x,y+4),rnd()*TAU,r,-length,r*(.6+rnd()*.6),[1,.92,.88],rnd());
      }
      const dx=sign*(14+rnd()*9), base=ledge(s,dx);
      calcite.put(s,f.at(dx,base-4),rnd()*TAU,2+rnd()*2,9+rnd()*16,2+rnd()*2,[1,.94,1],rnd());
      if(rnd()<.31*geode(s)){
        const color=rnd()<.18?[.12,.65,1.]:[.43,.054,1.];
        const pos=sign*(11.7+rnd()*4.5);
        for(let k=0;k<9;k++){
          const a=rnd()*TAU, x=pos+Math.cos(a)*1.65;
          const size=k===0 ? 1.73 : .29+rnd()*.91;
          quartz.put(s,f.at(x,ledge(s,x)-2),a,size,size*(5+rnd()*7),size,color,rnd());
        }
      }
    }
  }
  // A rugged arch visible across the reef long before the train enters.
  for(const mouth of [caveMouth,caveExit-8])for(let i=0;i<155;i++){
    const a=rnd()*Math.PI*1.38-.19*Math.PI, s=mouth+(rnd()-.5)*19;
    const f=station(s), x=Math.cos(a)*(22+rnd()*12), y=Math.sin(a)*(23+rnd()*14);
    rocks.put(s,f.at(x,y),TAU*rnd(),4+rnd()*5,4+rnd()*5,3+rnd()*6,[.84,.92,1.1],rnd());
  }
  for(const b of [rocks,calcite,quartz]) b.finish();
}
export { ledge, width, roof };
