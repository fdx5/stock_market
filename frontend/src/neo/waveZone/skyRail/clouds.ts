import * as THREE from "three";
import { air, airGlsl, airUniforms } from "./air";
import { Pass } from "./gpu";

/** A deck of cloud between 292 and 478 m, marched at reduced size and accumulated over frames. The line
 * climbs through it and runs above its tops. */
export function buildClouds(noise: THREE.Texture, mobile: boolean) {
  const scale = mobile ? 3 : 2;
  const make = () => new THREE.WebGLRenderTarget(4, 4, { count: 2, type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  let now = make(), last = make();
  const uniforms: Record<string, THREE.IUniform> = {
    ...airUniforms, shape: { value: noise }, depth: { value: null }, probe: air.probe,
    invProjection: { value: new THREE.Matrix4() }, camWorld: { value: new THREE.Matrix4() }, lastView: { value: new THREE.Matrix4() },
    bolt: { value: new THREE.Vector4() }, history: { value: null }, historyDepth: { value: null }, frame: { value: 0 }, nearFar: { value: new THREE.Vector2() },
  };
  const march = new Pass(`precision highp float; precision highp sampler3D;
    ${airGlsl}
    uniform sampler3D shape; uniform highp sampler2D depth; uniform sampler2D history, historyDepth, probe;
    uniform mat4 invProjection, camWorld, lastView; uniform float frame; uniform vec2 nearFar; uniform vec4 bolt;
    in vec2 uvp; layout(location=0) out vec4 o; layout(location=1) out vec4 od;
    const float LOW = 292., HIGH = 478.;
    float region(vec2 p){
      // Thick over the northern strait, thinning out toward the lounge so its sky stays open.
      return smoothstep(-900., -1700., p.y) * .54 + smoothstep(300., -900., p.y) * .06 - .05 - 1.1 * (1. - cosmic) * (1. - smoothstep(420., 980., length(p - vec2(812., -1785.))));
    }
    float density(vec3 p, bool fine){
      float h = (p.y - LOW) / (HIGH - LOW); if (h < 0. || h > 1.) return 0.;
      vec2 w = p.xz + clock * vec2(5.2, 1.6);
      float big = textureLod(noiseMap, w * .000148, 0.).r, mid = textureLod(noiseMap, w * .00052 + .3, 0.).g;
      float cov = region(p.xz) + cover * .52 + (big - .5) * .95 + (mid - .5) * .42;
      if (cov <= .02) return 0.;
      // Heads of different size and height stand out of the deck.
      float heads = textureLod(noiseMap, w * .00031 + (mid - .5) * .06, 0.).a, small = textureLod(noiseMap, w * .00117 + .4, 0.).a;
      float top = .20 + .62 * smoothstep(.18, .78, heads * .72 + small * .34) * (.45 + .9 * smoothstep(.30, .66, big)) ;
      float prof = smoothstep(0., .12, h) * (1. - smoothstep(top * .62, top + .05, h));
      float s = textureLod(shape, vec3(w.x, p.y * 1.4, w.y) * .0041, 0.).r;
      float d = clamp(s * 1.12 * prof - (1. - clamp(cov, 0., .93)) * .92, 0., 1.);
      if (d <= 0.) return 0.;
      if (fine){ float e = textureLod(shape, vec3(w.x, p.y, w.y) * .0149 + vec3(0., -clock * .004, 0.), 0.).g; d = clamp(d - (1. - e) * .42 * (1. - d * 1.2), 0., 1.); }
      // Inside the deck the line runs through clear halls: walls of cloud stream past instead of a grey wash.
      float near = length(p - eye) + (textureLod(noiseMap, w * .0021 + .7, 0.).b - .5) * 70.;
      return d * 1.55 * smoothstep(34., 150., near);
    }
    // Dual-lobe Henyey-Greenstein phase for cinema silver-lining forward scatter + soft back-scatter glow
    float phase(float c){
      float fwd = .031 / pow(1.62 - 1.56 * c, 1.5);
      float back = .028 / pow(1.25 + .95 * c, 1.5);
      return fwd * .85 + back * .35 + .048;
    }
    void main(){
      vec4 cp = invProjection * vec4(uvp * 2. - 1., 1., 1.); vec3 view = cp.xyz / cp.w; float stretch = length(view) / -view.z;
      vec3 d = normalize(mat3(camWorld) * view);
      float z = textureLod(depth, uvp, 0.).r; float zv = nearFar.x * nearFar.y / (nearFar.y - z * (nearFar.y - nearFar.x));
      float limit = z > .99999 ? 1e9 : zv * stretch;
      float t0, t1;
      if (abs(d.y) < 1e-4) { t0 = (eye.y > LOW && eye.y < HIGH) ? 0. : 1e9; t1 = 1e9; }
      else { float a = (LOW - eye.y) / d.y, b = (HIGH - eye.y) / d.y; t0 = max(0., min(a, b)); t1 = max(a, b); }
      float reach = ${mobile ? "5200." : "9000."};
      t1 = min(min(t1, limit), reach);
      float T = 1., mean = 0., mw = 0.; vec3 sum = vec3(0.);
      float n0 = fract(52.9829189 * fract(dot(gl_FragCoord.xy + 5.588238 * mod(frame, 64.), vec2(.06711056, .00583715))));
      if (t1 > t0){
        const int STEPS = ${mobile ? 26 : 56};
        float ph = phase(dot(d, moonDir));
        vec3 above = textureLod(probe, vec2(atan(d.x, -d.z) / 6.2831853 + .5, .72), 4.).rgb * 1.15 + fill * .62, below = fill * .34 + horizon * .07;
        // Steps grow with distance: fine close by, long toward the horizon.
        float span = t1 - t0, g = clamp(span / 900., 1.02, ${mobile ? "9." : "7."});
        for (int i = 0; i < STEPS; i++){
          float u0 = float(i) / float(STEPS), u = (float(i) + n0) / float(STEPS), u1 = float(i + 1) / float(STEPS);
          float a = (pow(g, u) - 1.) / (g - 1.), s0 = (pow(g, u0) - 1.) / (g - 1.), s1 = (pow(g, u1) - 1.) / (g - 1.);
          float t = t0 + span * a, dt = span * (s1 - s0);
          vec3 p = eye + d * t;
          float q = density(p, t < 3200.) * smoothstep(reach, reach * .62, t) * smoothstep(2., 34., t);
          if (q > .004){
            float ls = 0.; ${mobile ? "ls += density(p + moonDir * 34., false) * 60.; ls += density(p + moonDir * 110., false) * 110.;" : "ls += density(p + moonDir * 16., true) * 26.; ls += density(p + moonDir * 46., false) * 44.; ls += density(p + moonDir * 110., false) * 88.; ls += density(p + moonDir * 230., false) * 150.;"}
            float od1 = ls * .020; float lt = max(exp(-od1), .30 * exp(-od1 * .26));
            float h = (p.y - LOW) / (HIGH - LOW); float powder = 1. - .55 * exp(-q * 7.);
            vec3 amb = mix(below, above, smoothstep(.05, .95, h)) * (.55 + .45 * h);
            // The city warms the underside of its own cloud; aurora tints the upper billows!
            vec2 cd = (p.xz - vec2(812., -1785.)) / 680.;
            amb += mix(vec3(1.15, .52, .22), vec3(.16, .74, 1.), .25) * .44 * exp(-dot(cd, cd)) * (1. - h);
            amb += (auroraLow * .18 + auroraHigh * .10) * aurora * smoothstep(.35, 1., h);
            if (festival.w > 0.) {
              vec3 df = (p - festival.xyz) / 290.;
              amb += festivalHue * (.82 * festival.w) / (1. + dot(df,df));
            }
            // Lightning lights the cloud from inside.
            amb += vec3(.72, .82, 1.) * bolt.w * 26. * exp(-length(p - bolt.xyz) / 210.);
            vec3 L = keyLight * lt * ph * 5.8 * powder + amb * 1.22;
            float silver = (1.-lt) * exp(-od1*.4) * smoothstep(.3,.83,h);
            L += mix(vec3(.28,.54,.95),vec3(1.,.51,.27),dusk) * silver * (1.+1.5*ph);
            L *= .78+.22*smoothstep(.06,.85,h);
            L *= mix(vec3(1.),vec3(.37,.43,.68)+.31*h,blueHour);
            float sig = q * .034, tr = exp(-sig * dt);
            L = mix(L, airColor(d), airDepth(t, eye.y, p.y));
            sum += T * (1. - tr) * L; mean += t * T * (1. - tr); mw += T * (1. - tr);
            T *= tr; if (T < .012) { T = 0.; break; }
          }
        }
      }
      vec4 cur = vec4(sum, T); float dist = mw > .002 ? mean / mw : min(limit, 4000.);
      // Reproject by the cloud's own distance.
      vec4 lp = lastView * vec4(eye + d * dist, 1.); vec2 luv = lp.xy / lp.w * .5 + .5;
      if (frame > 0. && lp.w > 0. && all(greaterThan(luv, vec2(0.))) && all(lessThan(luv, vec2(1.)))){
        vec4 old = texture(history, luv); float oz = texture(historyDepth, luv).g, cz = min(limit, 2e4);
        float keep = .90 * step(abs(oz - cz), max(60., cz * .16));
        if (abs(old.a - cur.a) > .55) keep *= .6;
        cur = mix(cur, old, keep);
      }
      o = cur; od = vec4(dist, min(limit, 2e4), 0., 0.);
    }`, uniforms);
  const size = new THREE.Vector2();
  return {
    get textures() { return now.textures; },
    /** Where lightning is and how bright: xyz in the world, w from 0 to 1. */
    bolt: uniforms.bolt.value as THREE.Vector4,
    size,
    resize(w: number, h: number) {
      size.set(Math.max(2, Math.ceil(w / scale)), Math.max(2, Math.ceil(h / scale)));
      now.setSize(size.x, size.y); last.setSize(size.x, size.y); uniforms.frame.value = 0;
    },
    render(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, depth: THREE.Texture) {
      [now, last] = [last, now];
      uniforms.depth.value = depth; uniforms.history.value = last.textures[0]; uniforms.historyDepth.value = last.textures[1];
      uniforms.invProjection.value.copy(camera.projectionMatrixInverse); uniforms.camWorld.value.copy(camera.matrixWorld);
      uniforms.nearFar.value.set(camera.near, camera.far);
      march.render(renderer, now);
      uniforms.lastView.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      uniforms.frame.value++;
    },
    cut() { uniforms.frame.value = 0; },
    dispose() { now.dispose(); last.dispose(); march.dispose(); },
  };
}
