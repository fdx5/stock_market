import * as THREE from "three";
import { startVisibilityAwareInterval } from "../../pollVisibility";
import { panoramaBoard, panoramaMarkets, type PanoramaMarket } from "./marketWindows";
import { court, floorScale } from "./roomDimensions";

const turn = Math.PI * 2;
const sector = turn / panoramaMarkets.length;
const radius = 5;
const height = radius * sector * 1350 / 2560;
export const ringCenter = new THREE.Vector3(court.x * floorScale, 2.38, 0);
export const ringRadii = [3.45, 2.15] as const;
export const ringHeight = 1.85;

// A single arc occupies each third of the cylinder. The viewer reads the inside
// from left to right, while someone approaching the exhibit reads its outside.
function arc(index: number, inward: boolean) {
  const geometry = new THREE.CylinderGeometry(1, 1, 1, 64, 1, true, Math.PI - (index + .5) * sector, sector);
  if (inward) {
    const uv = geometry.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setX(i, 1 - uv.getX(i));
  }
  return geometry;
}

export function buildMarketPanorama(room: THREE.Scene, placeholder: THREE.Texture, anisotropy: number,
  onMarket: (market: PanoramaMarket) => void) {
  const preview = new THREE.Group();
  preview.position.copy(ringCenter);
  preview.scale.set(ringRadii[0], ringHeight, ringRadii[1]);
  room.add(preview);
  const theater = new THREE.Scene();
  theater.background = new THREE.Color("#061017");
  const eye = new THREE.PerspectiveCamera(70, 1, .05, 80);
  eye.rotation.order = "YXZ";
  const ray = new THREE.Raycaster(), pointer = new THREE.Vector2();
  const boards: ReturnType<typeof panoramaBoard>[] = [];
  const surfaces = panoramaMarkets.map((_, i) => {
    const outer = new THREE.Mesh(arc(i, false), new THREE.MeshBasicMaterial({ map: placeholder,
      side: THREE.DoubleSide, color: 0xc5dadb, toneMapped: false }));
    preview.add(outer);
    const screen = new THREE.Mesh(arc(i, true), new THREE.MeshBasicMaterial({ side: THREE.BackSide, toneMapped: false }));
    screen.scale.set(radius, height, radius);
    theater.add(screen);
    return { outer, screen };
  });
  // The reflection beneath the display falls off across the graphite plinth.
  const reflections = surfaces.map(({screen}) => {
    const material = new THREE.ShaderMaterial({
      uniforms: { board: { value: placeholder } }, side: THREE.BackSide,
      vertexShader: "varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
      fragmentShader: `varying vec2 vUv; uniform sampler2D board;
        void main(){vec3 ink=texture2D(board,vec2(vUv.x,(1.-vUv.y)*.45)).rgb;
        gl_FragColor=vec4(mix(vec3(.002,.005,.008),ink,.13*pow(vUv.y,3.)),1.);
        #include <colorspace_fragment>
        }`,
    });
    const reflection = new THREE.Mesh(screen.geometry, material);
    reflection.scale.set(radius, height * .38, radius);
    reflection.position.y = -height * .69 - .035;
    theater.add(reflection);
    return material;
  });
  for (const y of [-1, 1]) {
    const trim = new THREE.Mesh(new THREE.TorusGeometry(radius - .012, .014, 8, 160),
      new THREE.MeshBasicMaterial({ color: y < 0 ? 0xc2a37c : 0x6caaa9 }));
    trim.rotation.x = Math.PI / 2;
    trim.position.y = y * (height / 2 + .016);
    theater.add(trim);
  }
  let near = false, yaw = 0, pitch = 0, zoom = 1, aspect = 1, current = -1, resumeAt = 0;
  function refresh() { if (near && !document.hidden) boards.forEach(board => void board.refresh()); }
  const stop = startVisibilityAwareInterval(refresh, 60_000);
  const projection = () => {
    eye.aspect = aspect;
    // Cap the horizontal angle on ultrawide screens. Portrait retains the display
    // height and pans through a narrower strip instead of stretching its tiles.
    const wide = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(Math.PI / 3) / aspect));
    eye.fov = THREE.MathUtils.clamp(Math.min(72, wide) / zoom, 16, 85);
    eye.updateProjectionMatrix();
  };
  const point = (x: number, y: number, camera: THREE.Camera) => ray.setFromCamera(pointer.set(x, y), camera);
  return {
    setNear(value: boolean) {
      if (near === value) return;
      near = value;
      if (!near) return;
      if (!boards.length) panoramaMarkets.forEach((name, i) => {
        const board = panoramaBoard(name, anisotropy);
        boards.push(board);
        surfaces[i].outer.material.map = surfaces[i].screen.material.map = board.texture;
        surfaces[i].screen.material.needsUpdate = true;
        reflections[i].uniforms.board.value = board.texture;
      });
      refresh();
    },
    hitsExhibit(camera: THREE.Camera, x: number, y: number) {
      if (!near) return false;
      point(x, y, camera);
      return ray.intersectObjects(preview.children, false).length > 0;
    },
    open() { yaw = pitch = 0; zoom = 1; current = -1; resumeAt = performance.now() + 1100; projection(); },
    resize(w: number, h: number) { aspect = w / h; projection(); },
    look(dx: number, dy: number, viewportHeight: number) {
      const sensitivity = THREE.MathUtils.degToRad(eye.fov) / Math.max(1, viewportHeight);
      yaw = (yaw + dx * sensitivity) % turn;
      pitch = THREE.MathUtils.clamp(pitch + dy * sensitivity, -.53, .53);
      resumeAt = performance.now() + 1300;
    },
    magnify(ratio: number) { zoom = THREE.MathUtils.clamp(zoom * ratio, .88, 3); projection(); },
    face(name: PanoramaMarket) { yaw = -panoramaMarkets.indexOf(name) * sector; pitch = 0; resumeAt = performance.now() + 1500; },
    draw(renderer: THREE.WebGLRenderer, dt: number, playing: boolean, now: number) {
      if (playing && now >= resumeAt) yaw = (yaw - dt * .065) % turn;
      eye.rotation.set(pitch, yaw, 0);
      const index = THREE.MathUtils.euclideanModulo(Math.floor(-yaw / sector + .5), panoramaMarkets.length);
      if (index !== current) { current = index; onMarket(panoramaMarkets[index]); }
      renderer.render(theater, eye);
    },
    pick(x: number, y: number) {
      point(x, y, eye);
      for (let i = 0; i < surfaces.length; i++) {
        const uv = ray.intersectObject(surfaces[i].screen, false)[0]?.uv;
        if (uv) return boards[i]?.pick(uv.x, uv.y) ?? null;
      }
      return null;
    },
    dispose() {
      stop();
      room.remove(preview);
      boards.forEach(board => board.dispose());
      const geometries = new Set<THREE.BufferGeometry>();
      for (const root of [preview, theater]) root.traverse(object => {
        if (object instanceof THREE.Mesh) { geometries.add(object.geometry); object.material.dispose(); }
      });
      geometries.forEach(g => g.dispose());
    },
  };
}
