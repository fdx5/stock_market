import * as THREE from "three";
import type { Land } from "./land";
import { airGlsl } from "./air";
import { surfaceGlsl, surfaceUniforms } from "./surface";

/** One draw per carriage. Use carriage-space coordinates for the inlay and
 * recessed cabin, and world-space directions for reflections in the canopy. */
export function carriageFinish(land: Land, mobile: boolean) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, side: THREE.DoubleSide, uniforms: {
      ...surfaceUniforms(), ridge: {value:land.ridge}, lightFar: {value:land.lightFar},
      cover5: {value:land.cover},
    },
    vertexShader: `
      in vec3 paint, finish; in float coach; flat out float number;
      out vec3 world, axis, local, sight, base, coat;
      void main(){
        world = (modelMatrix * vec4(position,1.)).xyz;
        axis = mat3(modelMatrix)*normal;
        sight = (cameraPosition-world)*mat3(modelMatrix);
        number = coach; local = position; base = paint; coat = finish;
        gl_Position = projectionMatrix * viewMatrix * vec4(world,1.);
      }`,
    fragmentShader: `precision highp float;
      ${airGlsl}${surfaceGlsl}
      in vec3 world, axis, local, sight, base, coat;
      flat in float number;
      uniform sampler2D ridge, lightFar, cover5;
      out vec4 o;
      // Trace just the canopy against the same ridge map as the fjord. Distant
      // peaks and the lights of the bay move across the glass with the car.
      vec3 reflectedCoast(vec3 p,vec3 ray,vec3 sky){
        if (ray.y>.76 || cosmic>.98) return sky;
        float t=21., hit=0.;
        vec3 q=p;
        for(int i=0;i<${mobile ? 5 : 8};++i){
          vec3 at=p+ray*t;
          if(at.y<0. || at.y>1100.) break;
          vec2 uv=(at.xz-vec2(0.,-1280.))/25600.+.5;
          float landY=textureLod(ridge,uv,0.).r;
          float h=smoothstep(-6.-.034*t,6.+.034*t,landY-at.y);
          if(h>hit){hit=h; q=at;}
          if(hit>.98) break;
          t*=${mobile ? "2.75" : "1.92"};
        }
        vec2 offset=q.xz-vec2(0.,-1280.);
        vec3 lit=textureLod(lightFar,offset/25600.+.5,0.).rgb;
        vec3 coverAt=textureLod(cover5,offset/5120.+.5,1.).rgb;
        float snow=smoothstep(125.,315.,q.y);
        vec3 ridgeC=mix(vec3(.028,.050,.094),vec3(.56,.70,.95),snow)*(lit.r*keyLight+fill*1.35);
        ridgeC+=vec3(1.,.51,.19)*coverAt.b*coverAt.b*1.85;
        ridgeC*=1.-.52*coverAt.r;
        float water=1.-smoothstep(-.24,-.01,ray.y);
        vec3 reflected=mix(sky,vec3(.005,.135,.19)+.17*sky,water);
        return mix(reflected,ridgeC,hit*(1.-cosmic)*.90);
      }
      float stripe(float distanceToLine,float halfWidth,float aa){
        return 1.-smoothstep(halfWidth,halfWidth+aa,abs(distanceToLine));
      }
      void main(){
        vec3 n=normalize(axis), v=normalize(eye-world);
        if(dot(n,v)<0.) n=-n;
        vec3 r=reflect(-v,n), glass=skyMirror(r,.045);
        float facing=clamp(dot(n,v),0.,1.), fres=pow(1.-facing,3.);
        float z=local.z, y=local.y, x=abs(local.x);
        float aa=clamp(fwidth(y)+.18*fwidth(z),.006,.14);
        vec3 c;
        vec3 sea=vec3(.038,.74,1.), gold=vec3(1.,.56,.19);
        vec3 edge=mix(sea,vec3(.77,.22,1.),cosmic*.72);
        float pulse=pow(.5+.5*cos(z*.66-clock*1.7),6.);
        if(coat.x<.05){
          // Recessed salon seen through the smoked, curved canopy. The inner
          // bulkheads and seat backs shift behind the outer frame as we pass.
          glass=reflectedCoast(world,r,glass);
          vec3 ray=normalize(sight);
          vec2 room=local.zy-ray.zy*(.74/max(.38,abs(ray.x)));
          float paneIndex=(room.x-.48*room.y)/2.92;
          float bay=abs(fract(paneIndex+.5)-.5)*2.;
          float warmth=.67+.29*cos(floor(paneIndex+.5)*4.12+number*2.6);
          float aperture=(1.-smoothstep(.77,.95,bay))*smoothstep(.85,1.14,room.y)
                        *(1.-smoothstep(2.13,2.4,room.y))*(1.-smoothstep(5.4,6.5,abs(z)));
          float seat=length(vec2((bay-.42)*2.75,(room.y-1.05)*1.76));
          float shade=smoothstep(.81,1.,seat);
          vec3 lamp=mix(vec3(.07,.017,.009),vec3(.70,.26,.068),smoothstep(1.2,2.25,room.y));
          lamp+=vec3(1.55,.67,.19)*stripe(room.y-2.05,.016,aa);
          float shadeLine=stripe(room.y-1.87,.012,aa);
          lamp*=1.-.66*shadeLine;
          lamp+=vec3(.18,.72,1.)*stripe(room.y-1.11,.013,aa);
          float headrest=1.-smoothstep(.22,.32,length(vec2((bay-.44)*1.78,room.y-1.34)));
          c=vec3(.004,.015,.040)+lamp*aperture*shade*facing*warmth*(1.-headrest);
          float door=step(5.76,abs(z))*(1.-step(7.,abs(z)))*step(.5,x);
          if ((z<0. && number!=1.) || (z>0. && number!=3.)){
            c=mix(c,vec3(.008,.04,.066)+gold*.54*stripe(abs(z)-6.38,.03,aa),door);
            float code=abs(z)-6.06;
            for(int i=0;i<3;i++) {
              if(float(i)<number) c+=door*vec3(.73,.96,1.)*stripe(code-.17*float(i),.036,aa)*stripe(y-1.91,.113,aa);
            }
          }
          c+=glass*(.36+.53*fres)+edge*(.018+.13*fres);
          float roof=smoothstep(2.42,2.90,y);
          float joint=stripe(abs(fract((z+.22)/2.92)-.5),.006,.008);
          c*=1.-roof*joint*.54;
          c+=roof*gold*stripe(x-.25,.014,aa)*.53;
          c+=vec3(.26,.66,.98)*exp(-abs(r.y-.055)*28.)*.38;
          c+=gold*exp(-abs(r.y+.075)*65.)*.19;
        } else if (coat.z>0.) {
          c=base*coat.z*(.31+.18*pulse);
          if(base.b>base.r) c=mix(c,edge*coat.z,.46);
        } else {
          c=surface(n,v,base,coat.x,coat.y,1.);
          // A midnight-blue wave cut through the pearl side, edged in gold.
          float sweep=y-.94-.135*cos(z*.50)-.04*sin(z*1.2);
          float side=smoothstep(1.32,1.86,x)*(1.-smoothstep(1.3,1.55,y))*(1.-smoothstep(5.8,9.,abs(z)))*step(.7,base.r)*step(.70,base.g);
          float ink=stripe(sweep,.105,aa)*side;
          float pin=stripe(abs(sweep)-.138,.016,aa)*side;
          float shell=step(.7,base.r)*step(.70,base.g);
          c+=base*vec3(.16,.23,.38)*(.62+.38*n.y)*shell;
          c=mix(c,vec3(.008,.036,.09)+glass*.19,ink);
          c+=pin*(gold*.82+glass*.44);
          float gilded=step(.82,base.r)*(1.-step(.64,base.g));
          c+=gilded*vec3(.62,.24,.046);
          c+=glass*(.08+.18*fres)+edge*fres*.18;
          // Iridescent nose lacquer and a thin platinum ridge.
          float cap=smoothstep(7.3,10.5,abs(z))*smoothstep(.38,.85,n.y)*shell*(1.-gilded);
          c=mix(c,c*vec3(.52,.73,.94)+glass*.16,cap);
          // Tapered enamel inlay and twin bronze fillets meet on the nose.
          if (number!=2. && cap>.0){
            float aft=number==3. ? 1. : 0.;
            float flow=clamp((abs(z)-8.3+aft*.8)/5.2,0.,1.);
            float ridgeWidth=.068+.78*sin(flow*3.14159);
            float paint=cap*smoothstep(.02,.32,flow);
            vec3 lacquer=mix(vec3(.009,.032,.098),vec3(.012,.18,.28),flow)+glass*(.22+.49*fres);
            c=mix(c,lacquer,paint*(1.-smoothstep(ridgeWidth,ridgeWidth+aa,x)));
            c+=paint*stripe(x-ridgeWidth-.03,.019,aa)*(gold*.76+glass*.36);
            c+=paint*stripe(x-.065,.025,aa)*vec3(.19,.77,.96);
          }
          float bevel=smoothstep(.21,.96,n.y)*shell;
          c*=mix(vec3(.63,.72,.85),vec3(1.04,1.,.91),.38+.62*bevel);
          float vents=smoothstep(1.72,2.15,x)*(1.-smoothstep(.11,.17,abs(y-.49)))*
            (1.-smoothstep(1.02,1.14,abs(abs(z)-3.79)));
          float vane=stripe(fract((z+y*.44)*4.8)-.5,.23,min(.22,aa*2.));
          c=mix(c,vec3(.012,.026,.054)+glass*.05,vents*(.25+.64*vane));
          if (x>2.4){
            float seam=stripe(abs(fract(z*.42)-.5),.002,aa*.26);
            c*=1.-.56*seam;
            c+=edge*stripe(y-.24,.034,aa)*(.72+1.65*pulse);
          }
        }
        if(festival.w>0.){
          float glint=max(0.,dot(normalize(festival.xyz-world),r));
          c+=festivalHue*festival.w*(.42*pow(glint,12.)+1.8*pow(glint,85.));
        }
        o=vec4(throughAir(c,world),1.);
      }`,
  });
}
