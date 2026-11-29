import * as THREE from "three";
import { roomHalfDepth, roomHalfWidth } from "./roomDimensions";
import { Reflector } from "three/addons/objects/Reflector.js";

// Polished stone reflects the window mullions, LED colours and furniture.
// The room's main view stays at the display's native pixel ratio.
export function floorReflection(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
  if (!renderer.extensions.has("EXT_color_buffer_float")) return () => {};
  const floor = new Reflector(new THREE.PlaneGeometry(2 * roomHalfWidth, 2 * roomHalfDepth), {
    textureWidth: 608, textureHeight: 384, multisample: 0, clipBias: .002,
    shader: {
      name: "Honed stone reflection",
      uniforms: {color:{value:new THREE.Color()}, tDiffuse:{value:null}, textureMatrix:{value:new THREE.Matrix4()}},
      vertexShader: `
        uniform mat4 textureMatrix;
        varying vec4 reflection;
        varying vec3 world;
        void main() {
          reflection = textureMatrix * vec4(position, 1.);
          world = (modelMatrix * vec4(position, 1.)).xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        }`,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        varying vec4 reflection;
        varying vec3 world;
        void main(){
          vec2 uv = reflection.xy / reflection.w;
          vec2 blur = vec2(.0023,.0036);
          vec3 light = texture2D(tDiffuse, uv).rgb * .36;
          light += (texture2D(tDiffuse, uv + blur).rgb + texture2D(tDiffuse, uv - blur).rgb
                   + texture2D(tDiffuse, uv + vec2(blur.x,-blur.y)).rgb
                   + texture2D(tDiffuse, uv + vec2(-blur.x,blur.y)).rgb) * .16;
          float grazing = 1. - clamp(normalize(cameraPosition-world).y,0.,1.);
          gl_FragColor = vec4(light,.06+.33*pow(grazing,2.));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`
    }
  });
  const finish = floor.material as THREE.ShaderMaterial;
  finish.transparent = true; finish.depthWrite = false;
  floor.renderOrder = -1;
  floor.rotation.x = -Math.PI/2;
  floor.position.y = .002;
  const capture = floor.onBeforeRender;
  let last = -Infinity;
  floor.onBeforeRender = function(...args) {
    const now = performance.now();
    if (now - last < 45) return;
    last = now;
    capture.apply(this,args);
  };
  scene.add(floor);
  return () => { scene.remove(floor); floor.geometry.dispose(); floor.dispose(); };
}
