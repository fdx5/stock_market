import * as THREE from "three";
import { floorScale, roomHalfDepth, roomHalfWidth } from "./roomDimensions";
import { Reflector } from "three/addons/objects/Reflector.js";

/**
 * Honed marble slab planar reflection:
 *  - Uses a fixed Vogel disc so the blur doesn't crawl over moving highlights.
 *  - Modulates reflection clarity and strength by nocturne-grain.webp and the exact
 *    recessed slab grout grid so reflections break naturally across stone joints.
 */
export function floorReflection(scene: THREE.Scene, renderer: THREE.WebGLRenderer, roughnessMap: THREE.Texture) {
  if (!renderer.extensions.has("EXT_color_buffer_float")) return () => {};

  const floor = new Reflector(new THREE.PlaneGeometry(2 * roomHalfWidth, 2 * roomHalfDepth), {
    textureWidth: 1024,
    textureHeight: 640,
    multisample: 0,
    clipBias: .0025,
    shader: {
      name: "Honed stone reflection",
      uniforms: {
        color: { value: new THREE.Color() },
        tDiffuse: { value: null },
        tRoughness: { value: roughnessMap },
        textureMatrix: { value: new THREE.Matrix4() },
        slabStep: { value: new THREE.Vector2(2.5375 * floorScale, 2.05 * floorScale) },
        roomOrigin: { value: new THREE.Vector2(-10.15 * floorScale, -6.15 * floorScale) },
      },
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
        uniform sampler2D tRoughness;
        uniform vec2 slabStep;
        uniform vec2 roomOrigin;
        varying vec4 reflection;
        varying vec3 world;

        void main() {
          vec2 uv = reflection.xy / reflection.w;

          // Match slab grid & per-slab micro-roughness variation
          vec2 slabCoord = (world.xz - roomOrigin) / slabStep;
          vec2 slabCell = floor(slabCoord);
          vec2 slabFrac = fract(slabCoord);
          float jointX = smoothstep(0., .007, slabFrac.x) * (1. - smoothstep(.993, 1., slabFrac.x));
          float jointZ = smoothstep(0., .008, slabFrac.y) * (1. - smoothstep(.992, 1., slabFrac.y));
          float groutMask = jointX * jointZ;

          float offset = mod(slabCell.y * 11. + slabCell.x * 7., 13.) / 24.;
          float flip = mod(slabCell.x + slabCell.y, 2.);
          vec2 stoneUV = vec2(offset + mix(slabFrac.x, 1. - slabFrac.x, flip) * .55, .31 + (1. - slabFrac.y) * .46 + offset * .53);
          // Derive the mip footprint before fract/offset jumps across slab edges.
          // The grain controls polish and blur, never the projected position.
          vec2 scale = vec2(mix(.55, -.55, flip), -.46);
          float rough = textureGrad(tRoughness, stoneUV, dFdx(slabCoord) * scale, dFdy(slabCoord) * scale).g;
          // Scratches in the polish stretch reflections away from the eye.
          // A fine return at the centre keeps narrow brass edges defined.
          float ndv = clamp(normalize(cameraPosition - world).y, 0., 1.);
          float radius = mix(.0013,.0055,smoothstep(.19,.83,rough))*(.74+.56*ndv);
          vec3 light = vec3(0.);
          float weightSum = 0.;
          const float GOLDEN = 2.3999632;
          for (int i = 0; i < 8; i++) {
            float fi = float(i);
            float r = sqrt((fi + .5) / 8.) * radius;
            float a = fi * GOLDEN;
            vec2 off = vec2(cos(a), sin(a)) * vec2(r, r*(1.50+.7*(1.-ndv)));
            float w = 1. - .42 * (fi / 8.);
            vec3 tap = texture2D(tDiffuse, clamp(uv + off, .002, .998)).rgb;
            tap = tap / (1. + .28 * max(tap.r, max(tap.g, tap.b)));
            light += tap * w;
            weightSum += w;
          }
          light /= weightSum;

          float fresnel = pow(1. - ndv, 4.);
          float polish = mix(.36, .97, 1. - smoothstep(.30, .78, rough));
          // A polished grazing reflection softens into the grain underfoot.
          float alpha = (.066 + .58 * fresnel) * polish * groutMask;

          gl_FragColor = vec4(light, alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    },
  });

  const finish = floor.material as THREE.ShaderMaterial;
  // Reflector clones the shader uniforms. Share the slab's actual texture, including lite uploads.
  finish.uniforms.tRoughness.value = roughnessMap;
  finish.transparent = true;
  finish.depthWrite = false;
  floor.renderOrder = -1;
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = .0025;

  const capture = floor.onBeforeRender;
  const lastView = new THREE.Matrix4();
  const lastProjection = new THREE.Matrix4();
  let last = -Infinity;
  floor.onBeforeRender = function (...args) {
    const camera = args[2];
    // Skip offscreen reflection pass when camera pitches high upward and floor slabs aren't in view
    if (camera instanceof THREE.PerspectiveCamera && camera.rotation.x >= THREE.MathUtils.degToRad(camera.fov * .5)) return;
    const now = performance.now();
    // The reflected scene and its texture matrix must follow the same frame
    // as the viewer. Only throttle animated scenery when the view is still.
    if (now - last < 66 && lastView.equals(camera.matrixWorld)
        && lastProjection.equals(camera.projectionMatrix)) return;
    lastView.copy(camera.matrixWorld);
    lastProjection.copy(camera.projectionMatrix);
    last = now;
    capture.apply(this, args);
  };

  scene.add(floor);
  return () => {
    scene.remove(floor);
    floor.geometry.dispose();
    floor.dispose();
  };
}
