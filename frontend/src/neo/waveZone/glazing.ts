import * as THREE from "three";
import { Reflector } from "three/addons/objects/Reflector.js";
import { floorScale, heightScale } from "./roomDimensions";

// Only the room and its lights are reflected. In particular, the water,
// floor mirror and market display cannot trigger another capture.
export const INTERIOR_LAYER = 1;

export function frontGlazing(scene: THREE.Scene, viewer: THREE.PerspectiveCamera, height: number) {
  const geometry = new THREE.PlaneGeometry(19.94*floorScale,(height-.08)*heightScale);
  const pane = new Reflector(geometry,{
    textureWidth:1024, textureHeight:640, multisample:0, clipBias:.001,
    shader:{
      name:"Low iron double glazing",
      uniforms:{
        color:{value:new THREE.Color()},
        textureMatrix:{value:new THREE.Matrix4()},
        tDiffuse:{value:null},
      },
      vertexShader: /* glsl */ `
        uniform mat4 textureMatrix;
        varying vec3 world;
        varying vec4 reflected;
        void main(){
          world=(modelMatrix*vec4(position,1.)).xyz;
          reflected=textureMatrix*vec4(position,1.);
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        varying vec3 world;
        varying vec4 reflected;
        void main(){
          vec3 ray=normalize(cameraPosition-world);
          float ndv=clamp(ray.z,0.,1.);
          // Reflection from the second pane is slightly behind the first.
          // Shift it by the tangential component of the refracted ray.
          vec2 uv=reflected.xy/reflected.w;
          vec2 shift=vec2(-ray.x,ray.y)*.0022;
          vec3 front=texture2D(tDiffuse,uv).rgb;
          vec3 back=texture2D(tDiffuse,uv+shift).rgb;
          vec3 light=mix(front,back*vec3(.90,.98,.96),.23);
          // Limit the reflected pendant cores, keeping the LED readable.
          light/=1.+.64*max(light.r,max(light.g,light.b));
          float fresnel=.041+.42*pow(1.-ndv,5.);
          gl_FragColor=vec4(light+vec3(.003,.011,.012),fresnel);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    },
  });
  pane.position.set(0,height*.5*heightScale,-6.009*floorScale);
  pane.renderOrder=3;
  const material=pane.material as THREE.ShaderMaterial;
  material.transparent=true;
  material.depthWrite=false;
  pane.getReflectionCamera(viewer).layers.set(INTERIOR_LAYER);
  scene.traverse(o=>{ if(o instanceof THREE.Light) o.layers.enable(INTERIOR_LAYER); });

  const capture=pane.onBeforeRender;
  const view=new THREE.Matrix4(), projection=new THREE.Matrix4();
  let last=-Infinity;
  pane.onBeforeRender=function(...args) {
    const camera=args[2];
    if (camera!==viewer) return;
    const now=performance.now();
    if (now-last<100 && view.equals(camera.matrixWorld) && projection.equals(camera.projectionMatrix)) return;
    last=now;
    view.copy(camera.matrixWorld);
    projection.copy(camera.projectionMatrix);
    capture.apply(this,args);
  };
  scene.add(pane);
  return {
    pane,
    dispose(){
      scene.remove(pane);
      geometry.dispose();
      pane.dispose();
    },
  };
}
