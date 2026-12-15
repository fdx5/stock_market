import * as THREE from "three";
import { airGlsl } from "./air";
import { surfaceGlsl, surfaceUniforms } from "./surface";

/** One draw per carriage. Use carriage-space coordinates for the inlay and
 * recessed cabin, and world-space directions for reflections in the canopy. */
export function carriageFinish() {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, side: THREE.DoubleSide, uniforms: surfaceUniforms(),
    vertexShader: `
      in vec3 paint, finish;
      out vec3 world, axis, local, sight, base, coat;
      void main(){
        world = (modelMatrix * vec4(position,1.)).xyz;
        axis = mat3(modelMatrix)*normal;
        sight = (cameraPosition-world)*mat3(modelMatrix);
        local = position; base = paint; coat = finish;
        gl_Position = projectionMatrix * viewMatrix * vec4(world,1.);
      }`,
    fragmentShader: `precision highp float;
      ${airGlsl}${surfaceGlsl}
      in vec3 world, axis, local, sight, base, coat;
      out vec4 o;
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
        vec3 c=surface(n,v,base,coat.x,coat.y,1.);
        vec3 sea=vec3(.038,.74,1.), gold=vec3(1.,.56,.19);
        vec3 edge=mix(sea,vec3(.77,.22,1.),cosmic*.72);
        float pulse=pow(.5+.5*cos(z*.66-clock*1.7),6.);
        if(coat.x<.05){
          // Recessed salon seen through the smoked, curved canopy. The inner
          // bulkheads and seat backs shift behind the outer frame as we pass.
          vec3 ray=normalize(sight);
          vec2 room=local.zy-ray.zy*(.74/max(.38,abs(ray.x)));
          float bay=abs(fract((room.x-.48*room.y)/2.87+.5)-.5)*2.;
          float aperture=(1.-smoothstep(.77,.95,bay))*smoothstep(.85,1.14,room.y)
                        *(1.-smoothstep(2.13,2.4,room.y))*(1.-smoothstep(5.4,6.5,abs(z)));
          float seat=length(vec2((bay-.42)*2.75,(room.y-1.05)*1.76));
          float shade=smoothstep(.81,1.,seat);
          vec3 lamp=mix(vec3(.07,.017,.009),vec3(.70,.26,.068),smoothstep(1.2,2.25,room.y));
          lamp+=vec3(1.55,.67,.19)*stripe(room.y-2.05,.016,aa);
          c=vec3(.006,.024,.062)+lamp*aperture*shade*facing;
          c+=glass*(.18+.61*fres)+edge*(.035+.18*fres);
          c+=vec3(.26,.66,.98)*exp(-abs(r.y-.055)*28.)*.38;
          c+=gold*exp(-abs(r.y+.075)*65.)*.19;
        } else if (coat.z>0.) {
          c=base*coat.z*(.31+.18*pulse);
          if(base.b>base.r) c=mix(c,edge*coat.z,.46);
        } else {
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
          float cap=smoothstep(7.3,11.2,abs(z))*smoothstep(.45,.94,n.y)*shell*(1.-gilded);
          c=mix(c,c*vec3(.52,.73,.94)+glass*.16,cap);
          c+=cap*stripe(x-.35,.018,aa)*gold;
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
