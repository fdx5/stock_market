import * as THREE from "three";
import { cdn } from "../../staticCdn";
import { fetchGitAsset } from "../../gitAssets";

/**
 * The reef slam, rendered offline: a Blender (Mantaflow FLIP) simulation of a
 * surge striking the spire reef, with its whitewater, seen from the lounge.
 * frontend/scripts/wave-zone/reef_splash.py renders it (1536 px, every simulated
 * frame) and encode_video.py turns the frames into stacked-alpha videos (AV1,
 * with an H.264 fallback):
 * premultiplied colour on top, alpha as grey below. A video, not an atlas: the
 * hardware decoder hands over one frame at a time, so the slam plays at full
 * resolution and frame rate in a few MB of GPU memory, with no big image to
 * decode or upload on the main thread.
 *
 * It is a card: it turns about the vertical to face the viewer wherever they
 * stand in the room, its waterline pinned to the sea at the reef's seaward
 * face, where the surge strikes. The rock is a holdout in the render: water
 * behind it is cut out (no film of water clinging to an invisible rock), and
 * only the water that passes in front of it is left. So the card is drawn in
 * front of the web rock, which shows through the holes the holdout left.
 */
export const FLIPBOOK = {
  // Video frames (simulation frames 20..186; later the spent water floods
  // back toward the lounge and is not shown) and playback rate: the 30 fps
  // simulation is played 1.8x faster (a full-scale slam reads as slow motion).
  frames: 167,
  fps: 54,
  // Frame where the surge meets the face (simulation frame 32).
  contact: 12,
  // Quad size and centre in coast units, relative to the impact origin.
  size: 60 / 3,
  centreUp: 17 / 3,
  // Below this height in the quad (0..1) the card is faded out. The render's
  // own lower edge (a holdout plane 1.2 m above the sea, which the water's
  // foot follows in perspective) shapes the water; this only keeps the
  // simulated sea, which swells late in the fall, off the card.
  seaCut: .17,
  // The video keeps the render above this height (everything below is cut).
  crop: 1 - 896 / 1024,
} as const;

export const FLIPBOOK_LIFE = FLIPBOOK.frames / FLIPBOOK.fps;

export function reefFlipbook(mobile: boolean, moon: THREE.Vector3) {
  const uniforms = {
    video: { value: null as THREE.Texture | null },
    frame: { value: 0 },
    age: { value: 99 },
    strength: { value: 1 },
    flip: { value: 0 },
    // Per-reef variation of the one render, so the two slams differ: the
    // column leans (more with height, none at the waterline, so the rock's
    // cut-out stays put), and a narrower, shifted slice is stretched across
    // the card for a broader body.
    lean: { value: 0 },
    zoomX: { value: 1 },
    shiftX: { value: 0 },
    texelY: { value: 1 / 1600 },
    moon: { value: moon },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    premultipliedAlpha: true,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    vertexShader: `
      uniform float flip;
      varying vec2 vUv;
      void main() {
        vUv = vec2(flip > .5 ? 1. - uv.x : uv.x, uv.y);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      uniform sampler2D video;
      uniform float frame, age, strength, texelY, lean, zoomX, shiftX;
      varying vec2 vUv;
      const float FRAMES = ${FLIPBOOK.frames}.;
      const float SEA_CUT = ${FLIPBOOK.seaCut};
      const float CROP = ${FLIPBOOK.crop};
      vec4 sampleAt(float sx, float sy) {
        float y = clamp((sy - CROP) / (1. - CROP), texelY * 2., 1. - texelY * 2.);
        vec3 rgb = texture2D(video, vec2(sx, .5 + y * .5)).rgb;
        float rawA = texture2D(video, vec2(sx, y * .5)).g;
        // Codec noise lives near zero: snap it away in both planes.
        float a = clamp((rawA - .025) / .95, 0., 1.);
        return vec4(rgb * smoothstep(.0, .05, rawA), a);
      }
      void main() {
        float f = frame;
        // Where the water meets the sea the render was cut flat: dissolve that
        // line into a ragged, foamy waterline instead.
        float ragged = .012 * sin(vUv.x * 61. + age * 3.) + .008 * sin(vUv.x * 137. - age * 5.);
        // Late in the fall the spent water spreads into a wide sheet across
        // the foot of the render. The picture slides down through the fixed
        // waterline as the column comes down, so the falling water sinks into
        // the sea instead of fading in mid-air; and the card's sides are softened.
        float sinkT = smoothstep(104., FRAMES - 2., f);
        float sink = .34 * sinkT * sinkT;
        float cut = SEA_CUT + .04 * sinkT;
        float side = 1. - smoothstep(.34, .48, abs(vUv.x - .5));
        float sy = vUv.y + sink;
        float rise = max(sy - SEA_CUT, 0.);
        float sx = .5 + (vUv.x - .5 - lean * rise * rise) * zoomX + shiftX;
        vec4 c = vec4(0.);
        if (sy >= CROP && sy <= 1. && sx >= 0. && sx <= 1.) {
          c = sampleAt(sx, sy) * smoothstep(cut, cut + .045, vUv.y + ragged);
        }
        c *= side;
        // Grade into the bay's glowing cyan: only the brightest, thickest
        // whitewater stays white; thinner sheets, folds and the spray's edges
        // take the sea's colour.
        float luma = dot(c.rgb, vec3(.2126, .7152, .0722)) / max(c.a, .001);
        // (Linear values: the output's sRGB curve lightens and washes them.)
        vec3 cyan = vec3(.015, .42, .84) * (.26 + .80 * luma);
        vec3 white = vec3(.70, .92, 1.) * min(luma, 1.);
        float foam = smoothstep(.88, 1., luma) * smoothstep(.85, .99, c.a);
        c.rgb = mix(cyan, white, foam * .30) * c.a;
        // The last few tenths of a second: what is left melts into the foam.
        c *= 1. - smoothstep(FRAMES - 24., FRAMES - 1., f);
        c *= clamp(.75 + .30 * strength, .6, 1.);
        if (c.a < .003) discard;
        gl_FragColor = c;
        #include <colorspace_fragment>
      }`,
  });
  const geometry = new THREE.PlaneGeometry(1, 1);
  const mesh = new THREE.Mesh(geometry, material);
  // Anchor (parent space): the reef centre. The card belongs just seaward of
  // it; it is drawn scaled about the eye so it covers exactly the same pixels,
  // but in front of the rock.
  const anchor = new THREE.Vector3();
  const eye = new THREE.Vector3();
  const toCard = new THREE.Vector3();
  let size = 1;
  let reach = 3;
  let squash = 1;
  let rate = 1;
  const place = (camera: THREE.Camera) => {
    if (!mesh.parent) return;
    eye.setFromMatrixPosition(camera.matrixWorld);
    mesh.parent.worldToLocal(eye);
    const dx = eye.x - anchor.x, dz = eye.z - anchor.z;
    const len = Math.hypot(dx, dz) || 1;
    const yaw = Math.atan2(dx, dz);
    mesh.rotation.y = yaw;
    // A squashed card keeps its waterline (seaCut up the card) where it was.
    const centreY = anchor.y - (1 - squash) * size * (.5 - FLIPBOOK.seaCut);
    toCard.set(anchor.x - dx / len * .55 - eye.x, centreY - eye.y, anchor.z - dz / len * .55 - eye.z);
    const distance = toCard.length();
    const k = Math.max(.05, (distance - (reach + .55)) / distance);
    mesh.position.copy(eye).addScaledVector(toCard, k);
    mesh.scale.set(size * k, size * k * squash, 1);
    mesh.updateMatrixWorld();
  };
  mesh.onBeforeRender = (_r, _s, camera) => place(camera);
  mesh.visible = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = -3;

  // Phones get the 1024 video. AV1 where the browser decodes it (a third
  // smaller at the same quality), H.264 otherwise or if AV1 fails to load.
  const videoSize = mobile ? 1024 : 1536;
  uniforms.texelY.value = 1 / (videoSize * 896 / 1024 * 2);
  const video = document.createElement("video");
  video.crossOrigin = "anonymous";
  video.muted = true;
  video.defaultMuted = true;
  video.playsInline = true;
  video.setAttribute("playsinline", "");
  video.setAttribute("muted", "");
  video.preload = "auto";
  video.disablePictureInPicture = true;
  const texture = new THREE.VideoTexture(video);
  texture.colorSpace = THREE.SRGBColorSpace;
  // Mipmapped: from the sofa the card is a few hundred pixels tall, and an
  // unfiltered full-size frame would sparkle there.
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 4;
  uniforms.video.value = texture;

  let ready = false;
  let failed = false;
  let playing = false;
  // Prime the decoder once (a muted play then pause): it proves playback is
  // allowed here (iOS Low Power Mode refuses even muted video) and leaves the
  // first frame decoded, so the first slam starts on time. Until then, and if
  // it fails, the GPU spray stands in.
  const prime = () => {
    video.removeEventListener("canplaythrough", prime);
    video.play().then(() => {
      video.pause();
      video.currentTime = 0;
      ready = !failed;
    }).catch(() => { failed = true; ready = false; });
  };
  video.addEventListener("canplaythrough", prime);
  const h264 = cdn(`/3d/wave-zone/reef-splash-${videoSize}.mp4`);
  const av1 = cdn(`/3d/wave-zone/reef-splash-${videoSize}.av1.mp4`);
  const tryAv1 = video.canPlayType(`video/mp4; codecs="av01.0.${mobile ? "08" : "12"}M.08"`) !== "";
  // WebKit refuses to upload frames of a cross-origin <video> to WebGL even with
  // CORS headers, so the CDN file plays from a same-origin blob: URL.
  let source = "", blobUrl = "", viaBlob = false;
  const fetches = new AbortController();
  const play = (url: string) => {
    source = url;
    viaBlob = false;
    const direct = () => { if (source === url) { viaBlob = false; video.src = url; video.load(); } };
    if (!/^https?:/.test(url)) { direct(); return; }
    fetchGitAsset(url, { signal: fetches.signal })
      .then(response => response.ok ? response.blob() : Promise.reject(new Error(String(response.status))))
      .then(blob => {
        if (source !== url) return;
        if (blobUrl) URL.revokeObjectURL(blobUrl);
        blobUrl = URL.createObjectURL(blob);
        viaBlob = true;
        video.src = blobUrl;
        video.load();
      })
      .catch(() => { if (!fetches.signal.aborted) direct(); });
  };
  video.addEventListener("error", () => {
    if (fetches.signal.aborted) return;
    if (viaBlob) {
      // This browser plays no blob: media; stream the same file directly instead.
      viaBlob = false;
      video.addEventListener("canplaythrough", prime);
      video.src = source;
      video.load();
      return;
    }
    if (source === av1 && av1 !== h264) {
      // Claims AV1 but cannot decode this one: fall back to H.264.
      video.addEventListener("canplaythrough", prime);
      play(h264);
      return;
    }
    failed = true;
    ready = false;
  });
  video.addEventListener("ended", () => { playing = false; });
  play(tryAv1 ? av1 : h264);
  if (import.meta.env.DEV) {
    const w = window as unknown as { __reefVideos?: HTMLVideoElement[] };
    (w.__reefVideos ??= []).push(video);
  }

  return {
    mesh,
    uniforms,
    /** Place the card's centre (parent space); it faces the camera each frame. */
    anchorAt(x: number, y: number, z: number) { anchor.set(x, y, z); },
    /** Card size, how far in front of the anchor the rock reaches toward the viewer, and how much lower the slam stands (1 = as rendered). */
    setSize(cardSize: number, rockReach: number, height = 1) { size = cardSize; reach = rockReach; squash = height; },
    /** Make this reef's slam differ from the other's: lean, horizontal stretch and offset, playback rate. */
    vary(o: { lean?: number; zoomX?: number; shiftX?: number; rate?: number }) {
      uniforms.lean.value = o.lean ?? 0;
      uniforms.zoomX.value = o.zoomX ?? 1;
      uniforms.shiftX.value = o.shiftX ?? 0;
      rate = o.rate ?? 1;
    },
    /** Seconds the slam lasts at this reef's playback rate. */
    get life() { return FLIPBOOK_LIFE / rate; },
    /** Start a slam from its first frame. */
    start() {
      if (!ready) return;
      video.currentTime = 0;
      video.playbackRate = rate;
      uniforms.frame.value = 0;
      playing = true;
      video.play().catch(() => { playing = false; });
    },
    /** Each frame: follow the video's clock; true while the slam is showing. */
    update() {
      if (!playing) return false;
      uniforms.frame.value = video.currentTime * FLIPBOOK.fps;
      return true;
    },
    get ready() { return ready; },
    dispose() {
      fetches.abort();
      video.pause();
      video.removeAttribute("src");
      video.load();
      if (blobUrl) URL.revokeObjectURL(blobUrl);
      texture.dispose();
      material.dispose();
      geometry.dispose();
    },
  };
}
