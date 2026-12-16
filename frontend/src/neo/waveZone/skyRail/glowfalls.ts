import * as THREE from "three";
import { lakeDepth, caveExit, caveMouth, randomStream, sheet, station, type DepthKit } from "./depthKit";
import { roof, width } from "./grotto";

export function glowfalls(kit:DepthKit){
  const rnd=randomStream(73219);
  // Colonies cling to the limestone canopy, in dense, irregular pockets.
  const strand=kit.batch("glowworm strands",sheet(4,12,(u,v)=>[Math.cos(u*6.283185),-v,Math.sin(u*6.283185)]),`
    place(position,normal);
    wp.xz+=vec2(.12,.07)*uv.y*uv.y*sin(clock*.84+anchor.x*.75+uv.y*3.);
    tex.y*=extent.y;`,`
    void main(){
      float pulse=.72+.28*sin(seed*165.+clock*1.72-tex.y*.34);
      float beads=.5+.5*cos(tex.y*(6.+seed*6.));
      float k=pow(beads,4.);
      o=vec4(tint*(.11+k*4.)*pulse,1.);
    }`);
  const plume=kit.batch("subterranean falls",sheet(20,24,(u,v)=>[.08*Math.cos(u*10.)-.17*v*v,-v,u-.5]),`
    vec3 p=position;
    p.x-=.042*uv.y*sin(uv.x*17.+extent.w*6.);
    place(p,normal);`,`
    void main(){
      float u=tex.x, v=tex.y;
      vec2 q=vec2(u*1.3,v*.76-clock*.148);
      float curl=texture(noiseMap,vec2(u*.32+seed,v*.19-clock*.058)).g;
      q.x+=curl*.037;
      float a=texture(noiseMap,q*.49).r;
      float b=texture(noiseMap,q*vec2(1.3,.74)).b;
      float veil=smoothstep(.06,.28,u)*(1.-smoothstep(.78,.94,u));
      float stream=pow(smoothstep(.29,.74,a*.78+b*.27),2.);
      float foam=smoothstep(.78,.98,v+.16*b)*curl;
      float broken=texture(noiseMap,vec2(q.x*1.45,q.y*2.9)).g;
      float mist=veil*(.017+.52*stream+.31*foam)*(.09+.85*b)*(.29+broken);
      mist*=1.-smoothstep(.86+.06*broken,.97,v);
      mist*=smoothstep(-122.,-115.+3.*curl,wp.y);
      float d=distance(wp,eye);
      vec3 glint=tint*.69+vec3(.33,.46,.39)*(foam+stream);
      o=vec4(glint,mist*(1.-smoothstep(72.,206.,d)));
    }`,{transparent:true,depthWrite:false,forceSinglePass:true},4);
  const bloom=kit.batch("mineral mist",new THREE.PlaneGeometry(),`
    place(vec3(0.),normal);
    wp+=transpose(mat3(viewMatrix))*vec3(position.xy*extent.xy,0.);`,`
    void main(){
      vec2 q=tex*2.-1.;
      float g=max(0.,1.-dot(q,q));
      float shadow=texture(noiseMap,tex*.21+seed+clock*.004).g;
      float d=distance(eye,wp);
      float f=smoothstep(5.,15.,d)*(1.-smoothstep(94.,182.,d));
      f*=smoothstep(-122.,-117.,wp.y);
      o=vec4(tint*g*g*g*f*(shadow*.25+.044),1.);
    }`,{transparent:true,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.FrontSide},3);
  const lips=[caveMouth,caveExit-8];
  for(const center of [...lips,16178,16233,16281,16474,16625,16733,16965,17192]){
    const colour=center>17120?[1.85,.73,.16]:center>16310 && center<16860?[.63,1.64,1.52]:[.038,1.04,1.55];
    const portal=lips.includes(center);
    const high=center>16310 && center<16860;
    const sign=high ? (center===16625?-1:1) : (rnd()>.5 ? 1 : -1);
    for(let i=0;!high && i<(kit.mobile?76:140);i++){
      const s=center+(rnd()-.5)*(portal?18:42);
      const f=station(s), spread=width(s);
      const x=portal?(rnd()-.5)*38:sign*(6+15*rnd());
      const y=portal?25:roof(s)*Math.sqrt(Math.max(.24,1-(x/spread)**2));
      const r=.025+.049*rnd(), drop=y+3-Math.max(11,18-6*Math.sin(s*.38+x*.23)-5*rnd());
      if(drop<3)continue;
      strand.put(s,f.at(x,y+4),0,r,drop,r,colour,rnd());
    }
    if(portal){
      for(let i=0;i<=14;i++){
        const a=Math.PI*(i/14*1.18-.09);
        const f=station(center+(center===caveMouth?-8:9));
        bloom.put(center,f.at(Math.cos(a)*16,Math.sin(a)*17),0,17,17,1,colour,rnd());
      }
    }else if(high){
      for(let i=0;i<(15);i++){
        const s=center+i*(4.2), f=station(s), h=roof(s)+7;
        const x=sign*((73)+6*rnd()+9*Math.sin(i*.22));
        const bottom=lakeDepth(s,f.p.y);
        plume.put(s,f.at(x,h),f.angle+(sign<0?Math.PI:0),42,h+bottom+8,13+11*rnd(),colour,rnd());
        bloom.put(s,f.at(x*.91,-bottom+1),0,42,19,1,colour,rnd());
        if(i%4===0)bloom.put(s,f.at(x*.97,52),0,23,26,1,colour,rnd());
      }
    }
  }
  for(const b of [bloom,plume,strand])b.finish();
}
