import * as THREE from "three";
import { Pass } from "./gpu";
import { station, caveExit, deepCommon, type DepthKit } from "./depthKit";

// Integrate light in the water only up to the first solid surface. The dry
// glass cabin is drawn afterwards. Both passes use the full HDR target.
export function immersion(kit:DepthKit,world:THREE.WebGLRenderTarget){
  const inv = {value:new THREE.Matrix4()}, basis={value:new THREE.Matrix4()};
  const clip = {value:new THREE.Vector2()};
  const pass=new Pass(`precision highp float;
    ${deepCommon}
    uniform mat4 inv,basis;
    uniform vec2 clip;
    uniform vec3 opening;
    uniform sampler2D image;
    uniform highp sampler2D depths;
    in vec2 uvp;out vec4 o;
    float depthAt(vec2 uv){
      float z=textureLod(depths,uv,0.).r;
      return clip.x*clip.y/(clip.y-z*(clip.y-clip.x));
    }
    // Opposite depth pairs cancel a flat slope. Short and long radii
    // pick up contact under coral heads, crystal roots and eroded ledges.
    float contact(float z){
      vec2 px=1./vec2(textureSize(depths,0));
      float scale=clamp(.36*pixels/z,2.,19.);
      float occlusion=0.;
      vec2 axis=vec2(.92388,.38268);
      const int pairs=${kit.mobile ? 3 : 5};
      for(int i=0;i<pairs;i++){
        float radius=scale*(.41+float(i)*.44);
        vec2 du=px*axis*radius;
        vec2 heights=z-vec2(depthAt(uvp+du),depthAt(uvp-du));
        float reach=max(.072,radius*z/pixels);
        vec2 slopes=heights*inversesqrt(heights*heights+reach*reach);
        vec2 decay=1.-smoothstep(vec2(1.8),vec2(5.3),abs(heights)/reach);
        occlusion+=max(0.,dot(slopes,decay)-.11);
        axis=mat2(.36236,.93204,-.93204,.36236)*axis;
      }
      return 1.-.47*sat(occlusion/float(pairs))*(1.-smoothstep(58.,107.,z));
    }
    vec3 mirrorLake(vec3 c,vec3 p,vec3 d){
      vec2 warp=textureLod(noiseMap,p.xz*.014+clock*vec2(.004,.007),1.).rg;
      vec2 wave=warp+textureLod(noiseMap,p.xz*.063+warp*.012-clock*.008,1.).rg-1.;
      vec3 reflection=reflect(d,normalize(vec3(wave.x*.096,1.,wave.y*.092)));
      vec3 start=(p-eye)*mat3(basis), dir=reflection*mat3(basis);
      vec2 scale=vec2(.5/inv[0][0],.5/inv[1][1]);
      const int probes=${kit.mobile ? 12 : 24};
      float last=.4;
      for(int i=1;i<=probes;i++){
        float u=float(i)/float(probes);
        float t=1.2+170.*u*u;
        vec3 hit=start+t*dir;
        vec2 uv=.5-scale*hit.xy/hit.z;
        float edge=max(abs(uv.x-.5),abs(uv.y-.5));
        if(hit.z>=0. || edge>.5) break;
        float gap=-hit.z-depthAt(uv);
        if(gap>0. && gap<7.+19.*u){
          for(int j=0;j<4;j++){
            float mid=.5*(last+t);
            vec3 m=start+mid*dir;
            vec2 q=.5-scale*m.xy/m.z;
            if(-m.z>depthAt(q)){t=mid;uv=q;}else last=mid;
          }
          vec4 echo=textureLod(image,uv,0.);
          float f=.38+.48*pow(1.-abs(d.y),3.);
          f*=1.-smoothstep(.38,.5,edge);
          if(echo.a>.94)return mix(c,echo.rgb*vec3(.45,.84,.94),f*exp(-.007*t));
        }
        last=t;
      }
      return c;
    }
    void main(){
      vec3 view=(inv*vec4(uvp*2.-1.,1.,1.)).xyz;
      vec3 d=normalize(mat3(basis)*view);
      float z=texture(depths,uvp).r;
      float t=clip.x*clip.y/(clip.y-z*(clip.y-clip.x))*length(view);
      float surface=max(0.,-eye.y)/max(d.y,.0001);
      float dist=min(t,269.);
      float deep=smoothstep(15505.,15660.,passage)*(1.-smoothstep(15900.,16070.,passage));
      float sea=smoothstep(14830.,14978.,passage)*(1.-smoothstep(15368.,15530.,passage));
      float hall=smoothstep(16238.,16405.,passage)*(1.-smoothstep(16749.,16905.,passage));
      vec4 pixel=texture(image,uvp);
      vec3 c=pixel.rgb;
      if(t<108. && pixel.a>.95) c*=contact(t/length(view));
      if(hall>.001 && abs(pixel.a-.5)<.03 && t<188. && d.y<-.04)
        c=mix(c,mirrorLake(c,eye+d*t,d),hall);
      vec3 light=normalize(vec3(.39,1.,.21));
      float cosL=max(0.,dot(d,light));
      float h=smoothstep(-.43,.74,d.y);
      float abyss=smoothstep(47.,158.,-eye.y)*(1.-cave);
      float clarity=1.-abyss;
      vec3 haze=mix(vec3(.001,.025,.072),vec3(.004,.21,.44),h*h)
               +vec3(.018,.075,.096)*pow(cosL,4.);
      haze*=mix(vec3(1.),vec3(.14,.36,.58),abyss);
      vec3 mineral=lamp(passage);
      vec3 caveHaze=mix(vec3(.008,.013,.044),mineral*.047,.32+h*.66);
      haze=mix(haze,vec3(.0008,.008,.045)+vec3(.004,.052,.152)*h*h,deep);
      haze=mix(haze,vec3(.001,.042,.113)+vec3(.013,.305,.341)*h*h,sea);
      caveHaze=mix(caveHaze,mix(vec3(.003,.058,.091),vec3(.023,.126,.158),h),hall);
      haze=mix(haze,caveHaze,cave);
      // Looking through the underside of the moving sea.
      if(surface<t && d.y>.001 && cave<.999){
        vec2 q=(eye+d*surface).xz*.008;
        vec2 warp=texture(noiseMap,q*.53+clock*.006).rg-.5;
        vec3 swell=texture(noiseMap,q+warp*.18+vec2(.007,-.003)*clock).rgb;
        float rip=texture(noiseMap,q*2.6+swell.rg*.23-clock*.006).b;
        vec3 chop=texture(noiseMap,q*vec2(8.4,3.3)+warp*.66+clock*.007).rgb;
        rip=.73*rip+.27*chop.r;
        vec3 n=normalize(vec3(swell.r-.5,1.4,rip-.5));
        float lens=smoothstep(.57,.79,dot(n,d));
        float sun=pow(max(0.,dot(normalize(d+.24*(n-vec3(0.,1.,0.))),light)),42.);
        vec3 sky=vec3(.009,.29,.44)*(.33+1.4*rip)+vec3(.21,.73,.84)*lens*(.32+swell.g)
          +vec3(.86,1.,.88)*sun*4.2;
        float glint=pow(sat(.42+swell.r*.66+chop.b*.31-rip*.46),12.);
        sky+=vec3(.47,.94,.87)*glint*(.14+sun*3.);
        sky*=.34+.66*clarity;
        c=mix(sky,c,cave);
        dist=mix(min(surface,dist),dist,cave);
      }
      vec3 extinction=mix(vec3(.029,.016,.012),vec3(.021,.019,.016),cave);
      extinction*=1.-.49*hall-.44*sea-.51*deep;
      vec3 tr=exp(-max(0.,dist-5.)*extinction);
      // Longer wavelengths disappear first. Near silhouettes retain
      // specular detail while distant schools melt into the blue.
      tr*=mix(vec3(1.),vec3(.45,.81,.96),abyss*smoothstep(8.,88.,dist));
      float farFade=1.-smoothstep(170.,259.,dist);
      tr*=farFade;
      // In deep water the bright bands attenuate before the blue
      // scattering. Avoid the uniformly saturated look of a colour filter.
      float dyeLoss=.44*(1.-cave)*smoothstep(9.,77.,-eye.y)*smoothstep(2.,39.,dist);
      c*=mix(vec3(1.),vec3(.38,.84,.96),dyeLoss);
      // The caustic shaft field stays fixed in the world as the viewer turns.
      float scatter=0.;
      float jitter=fract(52.9829*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
      const int steps=${kit.mobile ? 5 : 9};
      float lengthLit=min(94.,dist);
      vec3 axis=mix(light,normalize(vec3(-.24,1.,.14)),cave);
      for(int i=0;i<steps;i++){
        float l=(float(i)+.2+.6*jitter)*lengthLit/float(steps);
        vec3 p=eye+d*l;
        vec2 q=p.xz-p.y*axis.xz/axis.y;
        vec3 ray=textureLod(noiseMap,q*.0051+clock*.0009,.8).rgb;
        float strand=smoothstep(.52,.8,ray.x*.65+ray.g*.26+ray.b*.25);
        scatter+=strand*strand*strand*exp(-l*.021);
      }
      float volume=scatter*lengthLit/float(steps);
      vec2 sunUV=(d.xz-light.xz*d.y)/max(.25,1.-.69*d.y);
      vec3 streaks=texture(noiseMap,sunUV*vec2(.41,.19)+eye.xz*.00035+clock*.0014).rgb;
      float beams=pow(sat(streaks.r+.72*streaks.g-.26),3.);
      volume+=beams*h*clarity*(1.-cave)*min(16.,dist*.27);
      vec3 shaft=mix(vec3(.16,.76,.89)*(.83+2.74*pow(cosL,5.)),mineral*.37,cave);
      c=mix(haze,c,tr)+shaft*volume*.037*(1.-.76*deep-.67*hall);
      // Integrate an inclined cone up to the visible cliff or lake. The
      // light fades at the rock edge and widens as it reaches the water.
      if(hall>.001) {
        vec2 delta=d.xz-d.y*vec2(.28,-.16);
        float k=max(.001,dot(delta,delta));
        for(int i=0;i<3;i++){
          vec3 pos=skylight[i];
          vec2 off=shaftOffset(eye,pos);
          float centre=clamp(-dot(off,delta)/k,0.,dist);
          vec3 hit=eye+centre*d;
          float rad=12.+.118*max(0.,pos.y-hit.y);
          vec2 q=off+delta*centre;
          float striae=textureLod(noiseMap,q*.011+clock*.0004,.6).r;
          float r=length(q)/rad;
          float air=exp(-1.56*r*r)*(.21+striae*striae*1.9);
          float spill=smoothstep(0.,31.,centre)*smoothstep(0.,18.,dist-centre+12.);
          vec3 ray=normalize(pos-eye);
          float sun=pow(sat(dot(ray,d)),84.)*smoothstep(length(pos-eye)-19.,length(pos-eye)+8.,dist);
          c+=hall*(vec3(.34,.69,.84)*air*spill*.36+vec3(.94,1.,.8)*sun*1.42);
        }
      }
      // Sunlight admits a narrow cone through the amber arch. Solids in
      // front of the mouth occlude it, including the passing train.
      float range=length(opening-eye);
      if(range<185.){
        float l=dot(opening-eye,d);
        float gap=length(opening-eye-l*d);
        float iris=(1.-smoothstep(0.,28.,gap))*smoothstep(0.,42.,l);
        float veil=smoothstep(l-62.,l+6.,dist)*(1.-smoothstep(104.,185.,range));
        c+=mix(vec3(.044,.46,.74),vec3(.63,.94,1.),iris*iris)*iris*veil;
      }
      gl_FragDepth=z; o=vec4(clamp(c,0.,8.),1.);
    }`,{...kit.uniforms,inv,basis,clip,opening:{value:station(caveExit+23).at(0,6)},image:{value:world.texture},depths:{value:world.depthTexture}},
    {depthTest:true,depthWrite:true,depthFunc:THREE.AlwaysDepth});
  return {
    draw(renderer:THREE.WebGLRenderer,camera:THREE.PerspectiveCamera,target:THREE.WebGLRenderTarget){
      inv.value.copy(camera.projectionMatrixInverse);basis.value.copy(camera.matrixWorld);
      clip.value.set(camera.near,camera.far);
      renderer.setRenderTarget(target);renderer.clear(true,true,false);pass.render(renderer,target);
    },
    dispose:()=>pass.dispose()
  };
}
