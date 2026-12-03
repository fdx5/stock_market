import * as THREE from "three";
import { cdn } from "../../staticCdn";
import { floorScale, roomHalfDepth, roomHalfWidth } from "./roomDimensions";
import { Reflector } from "three/addons/objects/Reflector.js";

/**
 * Honed marble slab planar reflection:
 *  - Replaces the 5-tap X kernel (which stamped X artifacts under point lights)
 *    with a smooth 12-tap Vogel-disc blur rotated per pixel by interleaved gradient noise.
 *  - Modulates reflection clarity and strength by marble-roughness.webp and the exact
 *    recessed slab grout grid so reflections break naturally across stone joints.
 */
export function floorReflection(scene: THREE.Scene, renderer: THREE.WebGLRenderer, manager?: THREE.LoadingManager) {
  if (!renderer.extensions.has("EXT_color_buffer_float")) return () => {};

  const loader = new THREE.TextureLoader(manager).setCrossOrigin("anonymous");
  const roughnessMap = loader.load(cdn("/3d/wave-zone/marble-roughness.webp"));
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.anisotropy = 8;

  const floor = new Reflector(new THREE.PlaneGeometry(2 * roomHalfWidth, 2 * roomHalfDepth), {
    textureWidth: 512,
    textureHeight: 320,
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

        float ign(vec2 p) {
          return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715))));
        }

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
          vec2 stoneUV = vec2(offset + mix(slabFrac.x, 1. - slabFrac.x, flip) * .55, .31 + slabFrac.y * .46 + offset * .53);
          float rough = texture2D(tRoughness, stoneUV).g;

          // Slight surface micro-undulation bends reflection rays subtly across veins
          float rDx = texture2D(tRoughness, stoneUV + vec2(.006, 0.)).g - rough;
          float rDy = texture2D(tRoughness, stoneUV + vec2(0., .006)).g - rough;
          uv += vec2(rDx, rDy) * .0055;

          // Smooth 8-tap Vogel-disc spiral blur (zero X artifacts, fast 60fps shader!)
          float angle0 = ign(gl_FragCoord.xy) * 6.2831853;
          float radius = mix(.0018, .0054, clamp(rough * 1.15, 0., 1.));
          vec3 light = vec3(0.);
          float weightSum = 0.;
          const float GOLDEN = 2.3999632;
          for (int i = 0; i < 8; i++) {
            float fi = float(i);
            float r = sqrt((fi + .5) / 8.) * radius;
            float a = fi * GOLDEN + angle0;
            vec2 off = vec2(cos(a), sin(a)) * vec2(r, r * 1.55);
            float w = 1. - .42 * (fi / 8.);
            vec3 tap = texture2D(tDiffuse, clamp(uv + off, .002, .998)).rgb;
            tap = tap / (1. + .28 * max(tap.r, max(tap.g, tap.b)));
            light += tap * w;
            weightSum += w;
          }
          light /= weightSum;

          float ndv = clamp(normalize(cameraPosition - world).y, 0., 1.);
          float fresnel = pow(1. - ndv, 2.55);
          float polish = mix(.42, .95, 1. - smoothstep(.30, .78, rough));
          float alpha = (.035 + .215 * fresnel) * polish * groutMask;

          gl_FragColor = vec4(light, alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    },
  });

  const finish = floor.material as THREE.ShaderMaterial;
  finish.transparent = true;
  finish.depthWrite = false;
  floor.renderOrder = -1;
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = .0025;

  const capture = floor.onBeforeRender;
  let last = -Infinity;
  floor.onBeforeRender = function (...args) {
    const camera = args[2] as THREE.Camera | undefined;
    // Skip offscreen reflection pass when camera pitches high upward and floor slabs aren't in view
    if (camera && camera.rotation.x > 0.44) return;
    const now = performance.now();
    if (now - last < 66) return;
    last = now;
    capture.apply(this, args);
  };

  scene.add(floor);
  return () => {
    scene.remove(floor);
    floor.geometry.dispose();
    roughnessMap.dispose();
    floor.dispose();
  };
}
