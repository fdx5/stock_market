import * as THREE from "three";

/**
 * The headland lighthouse's turning light: two soft beams sweep the bay once every
 * BEACON_PERIOD seconds, and the water they cross picks up a warm sheen and glitter.
 *
 * Kept gentle on purpose: the beams are faint haze rather than solid shafts, they fade
 * out long before reaching the lounge, and when one swings toward the viewer it dims
 * instead of flaring; only the lamp's small halo swells a little, the way a distant
 * light station "winks".
 *
 * The sea shader reads `beaconUniforms` (world-space lamp position and beam bearing).
 */
export const BEACON_PERIOD = 24;
const BEAM_LENGTH = 330;
const BEAM_RADIUS = 20;

export const beaconUniforms = {
  beaconPos: { value: new THREE.Vector3(0, -1000, 0) },
  beaconAngle: { value: 0 },
};

/** GLSL for the sea: a warm moving patch of light where a beam crosses the water. */
export const beaconSeaGlsl = `
uniform vec3 beaconPos;
uniform float beaconAngle;
// Light the beam throws on the sea at world position wpos, for surface normal N and view V.
vec3 beaconOnSea(vec3 wpos, vec3 N, vec3 V, float fresnel) {
  vec2 rel = wpos.xz - beaconPos.xz;
  float dist = length(rel);
  if (dist < 1. || beaconPos.y < -500.) return vec3(0.);
  vec2 dir = vec2(cos(beaconAngle), sin(beaconAngle));
  float ang = acos(clamp(abs(dot(rel / dist, dir)), 0., 1.));
  float beam = exp(-pow(ang / .075, 2.));
  float reach = smoothstep(12., 55., dist) * exp(-dist / 300.);
  float lit = beam * reach;
  if (lit < .002) return vec3(0.);
  vec3 L = normalize(beaconPos - wpos);
  float spec = pow(max(dot(N, normalize(L + V)), 0.), 90.);
  float sheen = .06 + .07 * fresnel;
  return vec3(1., .74, .44) * lit * (sheen + min(spec * .9, .5));
}`;

function haloTexture() {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const g = canvas.getContext("2d")!;
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, "rgba(255,236,200,1)");
  grad.addColorStop(.18, "rgba(255,206,140,.55)");
  grad.addColorStop(.5, "rgba(255,170,90,.12)");
  grad.addColorStop(1, "rgba(255,150,70,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Adds the turning beams and halo at `lamp` (world space); returns a disposer. */
export function buildBeacon(scene: THREE.Scene, lamp: THREE.Vector3, clock: { value: number }) {
  beaconUniforms.beaconPos.value.copy(lamp);

  // One open cone along +X from the lamp, mirrored for the second beam.
  const cone = new THREE.CylinderGeometry(.55, BEAM_RADIUS, BEAM_LENGTH, 28, 1, true);
  cone.translate(0, -BEAM_LENGTH / 2, 0);
  cone.rotateZ(Math.PI / 2);                    // axis now runs along +X, apex at the origin
  cone.rotateZ(-.035);                          // a slight downward tilt toward the sea
  const twin = cone.clone().rotateY(Math.PI);
  const beams = new THREE.BufferGeometry();
  const merged = [cone, twin];
  const positions: number[] = [], normals: number[] = [], indices: number[] = [];
  let offset = 0;
  for (const part of merged) {
    const p = part.attributes.position, n = part.attributes.normal, idx = part.index!;
    for (let i = 0; i < p.count; i++) { positions.push(p.getX(i), p.getY(i), p.getZ(i)); normals.push(n.getX(i), n.getY(i), n.getZ(i)); }
    for (let i = 0; i < idx.count; i++) indices.push(idx.getX(i) + offset);
    offset += p.count;
  }
  beams.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  beams.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  beams.setIndex(indices);
  cone.dispose(); twin.dispose();

  const uniforms = { clock, lamp: { value: lamp.clone() }, beamLength: { value: BEAM_LENGTH } };
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
    vertexShader: `
      varying vec3 wp;
      varying vec3 wn;
      void main(){
        vec4 w = modelMatrix * vec4(position, 1.);
        wp = w.xyz;
        wn = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `
      uniform float clock, beamLength;
      uniform vec3 lamp;
      varying vec3 wp;
      varying vec3 wn;
      float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vnoise(vec2 p){
        vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        return mix(mix(h21(i), h21(i + vec2(1., 0.)), f.x), mix(h21(i + vec2(0., 1.)), h21(i + vec2(1., 1.)), f.x), f.y);
      }
      void main(){
        vec3 fromLamp = wp - lamp;
        float along = clamp(length(fromLamp) / beamLength, 0., 1.);
        vec3 axis = normalize(fromLamp);
        vec3 toEye = normalize(cameraPosition - wp);
        // Soft volume: brightest through the middle of the shaft, fading to nothing at its rim.
        float body = pow(abs(dot(normalize(wn), toEye)), 1.6);
        // Haze drifting through the light, so the shaft reads as air, not a solid cone.
        float haze = .72 + .28 * vnoise(vec2(along * 9. - clock * .25, clock * .12 + wp.y * .05));
        float fade = pow(1. - along, 1.7) * smoothstep(0., .04, along);
        // Looking down the beam would stack its whole length into a glare: dim it instead.
        float facing = abs(dot(axis, normalize(cameraPosition - lamp)));
        float glare = 1. - .7 * smoothstep(.55, .97, facing);
        // Additive blending already applies alpha. Let the air carry the
        // light through the edges of the beam without squaring its density.
        float a = .059 * body * haze * fade * glare;
        gl_FragColor = vec4(vec3(1., .80, .52), a);
      }`,
  });
  const beamMesh = new THREE.Mesh(beams, material);
  beamMesh.position.copy(lamp);
  beamMesh.frustumCulled = false;
  beamMesh.renderOrder = 4;

  const halo = new THREE.Sprite(new THREE.SpriteMaterial({
    map: haloTexture(), color: 0xffd9a0, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending, toneMapped: false, opacity: .5,
  }));
  halo.position.copy(lamp);
  halo.renderOrder = 5;

  const toLounge = new THREE.Vector2();
  beamMesh.onBeforeRender = (_renderer, _scene, camera) => {
    const angle = clock.value * Math.PI * 2 / BEACON_PERIOD;
    beaconUniforms.beaconAngle.value = angle;
    // Rotation about Y by -angle points the +X beam along (cos angle, sin angle) in XZ.
    beamMesh.rotation.y = -angle;
    beamMesh.updateMatrixWorld();
    // The lamp "winks" softly as either beam swings past the viewer.
    toLounge.set(camera.position.x - lamp.x, camera.position.z - lamp.z).normalize();
    const facing = Math.abs(Math.cos(angle) * toLounge.x + Math.sin(angle) * toLounge.y);
    const wink = Math.pow(facing, 40);
    halo.scale.setScalar(10 + 8 * wink);
    halo.material.opacity = .5 + .3 * wink;
  };

  scene.add(beamMesh, halo);
  return () => {
    scene.remove(beamMesh, halo);
    beams.dispose();
    material.dispose();
    halo.material.map?.dispose();
    halo.material.dispose();
    beaconUniforms.beaconPos.value.set(0, -1000, 0);
  };
}
