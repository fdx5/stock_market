import * as THREE from "three";
import { startVisibilityAwareInterval } from "../../pollVisibility";
import { BOARD_SIZE, panoramaBoard, panoramaMarkets, type PanoramaMarket } from "./marketWindows";
import { court, floorScale } from "./roomDimensions";

const turn = Math.PI * 2;
const sector = turn / panoramaMarkets.length;
const radius = 5;
const height = radius * sector * 1350 / 2560;
export const ringCenter = new THREE.Vector3(court.x * floorScale, 2.38, 0);
export const ringRadii = [3.45, 2.15] as const;
export const ringHeight = 1.85;
/** Deepest zoom: the smallest of 500 tiles grows wide enough to carry a name. */
const MAX_ZOOM = 20;
/** Below this many screen pixels per board texel the board itself is sharp enough. */
const DETAIL_MIN_SCALE = 1.2;
const DETAIL_MAX_SIDE = 2048;

// Zoomed detail layer: one canvas per board holding a window of it, redrawn at
// screen resolution, mapped back onto the same cylinder by its UV rectangle.
const detailVertex = "varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}";
const detailFragment = `varying vec2 vUv; uniform sampler2D detail; uniform vec4 rect;
  void main(){
    vec2 q=(vUv-rect.xy)/(rect.zw-rect.xy);
    if(q.x<0.||q.y<0.||q.x>1.||q.y>1.) discard;
    vec4 c=texture2D(detail,q);
    if(c.a<.5) discard;
    gl_FragColor=vec4(c.rgb,1.);
    #include <colorspace_fragment>
  }`;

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
  const details = surfaces.map(({screen}) => {
    const material = new THREE.ShaderMaterial({
      uniforms: { detail: { value: placeholder }, rect: { value: new THREE.Vector4() } },
      vertexShader: detailVertex, fragmentShader: detailFragment, side: THREE.BackSide, depthWrite: false,
    });
    const mesh = new THREE.Mesh(screen.geometry, material);
    // A hair inside the screen, drawn after it, so it always wins over the board.
    mesh.scale.set(radius * .998, height, radius * .998);
    mesh.renderOrder = 2;
    mesh.visible = false;
    theater.add(mesh);
    return { mesh, material, canvas: null as HTMLCanvasElement | null, ctx: null as CanvasRenderingContext2D | null,
      texture: null as THREE.CanvasTexture | null, version: -1 };
  });
  const detailView = { g0: 0, y0: 0, w: 0, h: 0, scale: 0, cw: 0, ch: 0, at: 0, on: false };
  const buffer = new THREE.Vector2(), probe = new THREE.Vector3();
  const hideDetail = () => { if (detailView.on) { details.forEach(d => { d.mesh.visible = false; }); detailView.on = false; } };
  // Where the view ray through (nx, ny) meets the screen cylinder: g runs 0..3
  // across the three boards (board = floor(g), board texel x = fract(g) * width),
  // y is the board texel row, unclamped above and below the board.
  const sample = (nx: number, ny: number) => {
    probe.set(nx, ny, .5).unproject(eye).sub(eye.position);
    const t = radius / Math.max(1e-6, Math.hypot(probe.x, probe.z));
    const theta = Math.atan2(probe.x, probe.z);
    return { g: (Math.PI + .5 * sector - theta) / sector, y: (.5 - probe.y * t / height) * BOARD_SIZE.height };
  };
  function updateDetail(renderer: THREE.WebGLRenderer, now: number) {
    if (zoom < 1.15 || !boards.length) { hideDetail(); return; }
    renderer.getDrawingBufferSize(buffer);
    const pw = buffer.x, ph = buffer.y;
    if (!pw || !ph) return;
    eye.updateMatrixWorld();
    const centre = sample(0, 0), count = panoramaMarkets.length;
    let gMin = Infinity, gMax = -Infinity, yMin = Infinity, yMax = -Infinity;
    for (let ix = 0; ix <= 6; ix++) for (let iy = 0; iy <= 6; iy++) {
      const hit = sample(ix / 3 - 1, iy / 3 - 1);
      const g = centre.g + THREE.MathUtils.euclideanModulo(hit.g - centre.g + count / 2, count) - count / 2;
      gMin = Math.min(gMin, g); gMax = Math.max(gMax, g);
      yMin = Math.min(yMin, hit.y); yMax = Math.max(yMax, hit.y);
    }
    const span = sample(0, -1).y - sample(0, 1).y;
    const k = Math.min(1.3, DETAIL_MAX_SIDE / pw, DETAIL_MAX_SIDE / ph);
    const cw = Math.round(pw * k), ch = Math.round(ph * k);
    // A margin around the view lets small pans reuse the last drawing.
    const margin = THREE.MathUtils.clamp(k, 1.05, 1.3);
    const scale = ph * k / (span * margin);
    if (scale < DETAIL_MIN_SCALE) { hideDetail(); return; }
    const v = detailView;
    const covered = v.on && v.cw === cw && v.ch === ch && Math.abs(scale / v.scale - 1) < .12
      && gMin >= v.g0 && gMax <= v.g0 + v.w && yMin >= v.y0 && yMax <= v.y0 + v.h;
    const fresh = details.every((d, i) => !d.mesh.visible || d.version === boards[i].version);
    if (covered && fresh) return;
    // Keep the old (still correctly registered) drawing while the view moves fast.
    if (v.on && now - v.at < 90) return;
    v.scale = scale; v.cw = cw; v.ch = ch; v.at = now; v.on = true;
    v.w = cw / scale / BOARD_SIZE.width; v.h = ch / scale;
    v.g0 = (gMin + gMax) / 2 - v.w / 2;
    v.y0 = (yMin + yMax) / 2 - v.h / 2;
    details.forEach((d, i) => {
      // The board may sit one full turn either side of the unwrapped window.
      const at = [i - count, i, i + count].find(j => j < v.g0 + v.w && j + 1 > v.g0);
      if (at === undefined) { d.mesh.visible = false; return; }
      if (!d.canvas || d.canvas.width !== cw || d.canvas.height !== ch) {
        d.texture?.dispose();
        d.canvas ??= document.createElement("canvas");
        d.canvas.width = cw; d.canvas.height = ch;
        d.ctx = d.canvas.getContext("2d");
        d.texture = new THREE.CanvasTexture(d.canvas);
        d.texture.colorSpace = THREE.SRGBColorSpace;
        d.texture.generateMipmaps = false;
        d.texture.minFilter = THREE.LinearFilter;
        d.material.uniforms.detail.value = d.texture;
      }
      const x0 = (v.g0 - at) * BOARD_SIZE.width;
      d.version = boards[i].version;
      if (!boards[i].paintDetail(d.ctx!, x0, v.y0, scale)) { d.mesh.visible = false; return; }
      d.texture!.needsUpdate = true;
      d.material.uniforms.rect.value.set(x0 / BOARD_SIZE.width, 1 - (v.y0 + v.h) / BOARD_SIZE.height,
        (x0 + cw / scale) / BOARD_SIZE.width, 1 - v.y0 / BOARD_SIZE.height);
      d.mesh.visible = true;
    });
  }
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
    eye.fov = THREE.MathUtils.clamp(Math.min(72, wide) / zoom, 2, 85);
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
    /** Zoom about the screen point (nx, ny) in NDC, which stays under the cursor or fingers. */
    magnify(ratio: number, nx = 0, ny = 0) {
      const next = THREE.MathUtils.clamp(zoom * ratio, .88, MAX_ZOOM);
      if (next === zoom) return;
      const tv = () => Math.tan(THREE.MathUtils.degToRad(eye.fov) / 2);
      const before = { x: Math.atan(nx * tv() * aspect), y: Math.atan(ny * tv()) };
      zoom = next;
      projection();
      yaw = (yaw - before.x + Math.atan(nx * tv() * aspect)) % turn;
      pitch = THREE.MathUtils.clamp(pitch + before.y - Math.atan(ny * tv()), -.53, .53);
      resumeAt = performance.now() + 1300;
    },
    resetZoom() { zoom = 1; pitch = 0; projection(); resumeAt = performance.now() + 1300; },
    face(name: PanoramaMarket) { yaw = -panoramaMarkets.indexOf(name) * sector; pitch = 0; resumeAt = performance.now() + 1500; },
    draw(renderer: THREE.WebGLRenderer, dt: number, playing: boolean, now: number) {
      // Hold still while zoomed in: the reader is reading tiles.
      if (playing && now >= resumeAt && zoom <= 1.15) yaw = (yaw - dt * .065) % turn;
      eye.rotation.set(pitch, yaw, 0);
      const index = THREE.MathUtils.euclideanModulo(Math.floor(-yaw / sector + .5), panoramaMarkets.length);
      if (index !== current) { current = index; onMarket(panoramaMarkets[index]); }
      updateDetail(renderer, now);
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
      details.forEach(d => d.texture?.dispose());
      const geometries = new Set<THREE.BufferGeometry>();
      for (const root of [preview, theater]) root.traverse(object => {
        if (object instanceof THREE.Mesh) { geometries.add(object.geometry); object.material.dispose(); }
      });
      geometries.forEach(g => g.dispose());
    },
  };
}
