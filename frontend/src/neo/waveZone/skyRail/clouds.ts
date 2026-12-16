import * as THREE from "three";
import { air, airGlsl, airUniforms } from "./air";
import { Pass } from "./gpu";

/** A deck of cloud between 244 and 508 m, marched at reduced size and accumulated over frames. The line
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
    const float LOW = 244., HIGH = 508.;
    float region(vec2 p){
      // Thick over the northern strait, thinning out toward the lounge so its sky stays open.
      return (1.-smoothstep(-1700.,-900.,p.y)) * .54 + (1.-smoothstep(-900.,300.,p.y)) * .06 - .05 - 1.1 * (1. - cosmic) * (1. - smoothstep(420., 980., length(p - vec2(812., -1785.))));
    }
    float density(vec3 p, bool fine){
      float h = (p.y - LOW) / (HIGH - LOW); if (h < 0. || h > 1.) return 0.;
      vec2 w = p.xz + clock * vec2(5.2, 1.6);
      float big = textureLod(noiseMap, w * .000148, 0.).r, mid = textureLod(noiseMap, w * .00052 + .3, 0.).g;
      float cov = region(p.xz) + cover * .52 + (big - .5) * .95 + (mid - .5) * .42;
      if (cov <= .02) return 0.;
      // Heads of different size and height stand out of the deck.
      float heads = textureLod(noiseMap, w * .00031 + (mid - .5) * .06, 0.).a, small = textureLod(noiseMap, w * .00117 + .4, 0.).a;
      // Ragged bases carry trailing wisps under the main deck. Both boundaries
      // vary in world space, so the train never crosses a flat ceiling.
      float floorH = .08+.34*mid+.16*(small-.5)+.10*(heads-.5);
      float top = min(.985, floorH+.19+.415*smoothstep(.20,.76,heads*.66+small*.38)
                        *(.45+.87*smoothstep(.30,.66,big)));
      float prof = smoothstep(floorH-.105,floorH+.18,h)*(1.-smoothstep(mix(floorH,top,.62),top,h));
      // The maximum possible body value is 1.43, even before
      // erosion. Empty space never needs a 3D texture sample.
      float threshold=(1.-min(cov,.91))*.97;
      if (prof*1.43<=threshold) return 0.;
      vec3 local = vec3(w.x,p.y*1.23,w.y)*.0041;
      vec2 curls = textureLod(shape,local,0.).rg;
      float body = curls.r*1.20 + (curls.g-.5)*.46;
      float d = clamp(body*prof-threshold,0.,1.);
      if (d<=0.) return 0.;
      if (fine) {
        float eddy = textureLod(shape,local*2.37-vec3(0.,clock*.006,0.),0.).g;
        d = max(0.,d-(1.-eddy)*.52*(1.-d*.82));
      }
      float range = length(p-eye);
      float near = range + (curls.g-.5)*54.;
      return d * 1.27 * smoothstep(18.,116.,near);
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
        float crossing = smoothstep(226.,316.,eye.y)*(1.-smoothstep(412.,507.,eye.y))*(1.-cosmic);
        // Keep the line of travel readable through gaps between the cloud banks.
        float opening = crossing*(1.-smoothstep(.12,.72,length(uvp*2.-1.)));
        float lightAngle = max(0.,dot(d,moonDir));
        vec3 edgeLight = mix(auroraLow,auroraHigh,.46+.37*d.x);
        vec3 rimColor = edgeLight*aurora*.39+keyLight*.48;
        vec3 shadowTint = mix(vec3(.56,.65,.90),vec3(.91,.55,.77),dusk);
        vec3 sunRim = mix(vec3(.28,.54,.95),vec3(1.,.44,.17),dusk);
        float arc = (1.-cosmic)*smoothstep(224.,405.,eye.y);
        vec3 above = textureLod(probe, vec2(atan(d.x, -d.z) / 6.2831853 + .5, .72), 4.).rgb * 1.15 + fill * .62, below = fill * .26 + horizon * .05;
        // Steps grow with distance: fine close by, long toward the horizon.
        float span = t1 - t0, g = clamp(span / 900., 1.02, ${mobile ? "9." : "7."});
        // The step boundaries form a geometric progression. Compute the
        // ratio and sub-step offset once instead of three powers per step.
        float ratio=pow(g,1./float(STEPS));
        float segment=span*(ratio-1.)/(g-1.);
        float offset=(pow(g,n0/float(STEPS))-1.)/(ratio-1.);
        float cursor=t0;
        vec3 skyAlongRay=airColor(d);
        for (int i = 0; i < STEPS; i++){
          float t=cursor+segment*offset, dt=segment;
          cursor+=segment;
          segment*=ratio;
          vec3 p = eye + d * t;
          float q = density(p, t < 3200.) * (1.-smoothstep(reach*.62,reach,t)) * smoothstep(2., 34., t);
          if (q > .004){
            float ls = 0.; ${mobile ? "ls += density(p + moonDir * 34., false) * 60.; ls += density(p + moonDir * 110., false) * 110.;" : "ls += density(p + moonDir * 16., true) * 26.; ls += density(p + moonDir * 46., false) * 44.; ls += density(p + moonDir * 110., false) * 88.; ls += density(p + moonDir * 230., false) * 150.;"}
            float od1 = ls * .020; float lt = max(exp(-od1), .30 * exp(-od1 * .26));
            float h = (p.y - LOW) / (HIGH - LOW); float powder = 1. - .55 * exp(-q * 7.);
            vec3 amb = mix(below, above, smoothstep(.05, .95, h)) * (.55 + .45 * h);
            // The city warms the underside of its own cloud; aurora tints the upper billows!
            vec2 cd = (p.xz - vec2(812., -1785.)) / 680.;
            amb += mix(vec3(1.15, .52, .22), vec3(.16, .74, 1.), .25) * .44 * exp(-dot(cd, cd)) * (1. - h);
            amb += edgeLight * (.27 * aurora) * smoothstep(.35, 1., h);
            amb *= mix(shadowTint,vec3(1.),lt);
            if (festival.w > 0.) {
              vec3 df = (p - festival.xyz) / 290.;
              amb += festivalHue * (.82 * festival.w) / (1. + dot(df,df));
            }
            // Lightning lights the cloud from inside.
            if(bolt.w>0.) amb += vec3(.72, .82, 1.) * bolt.w * 26. * exp(-length(p - bolt.xyz) / 210.);
            vec3 L = keyLight * lt * ph * 5.8 * powder + amb * 1.22;
            float silver = (1.-lt) * exp(-od1*.4) * smoothstep(.3,.83,h);
            L += sunRim * silver * (1.12+1.5*ph);
            L *= .78+.22*smoothstep(.06,.85,h);
            L *= mix(vec3(1.),vec3(.37,.43,.68)+.31*h,blueHour);
            float edge = lt*(1.-powder)*smoothstep(.12,.78,h);
            L += rimColor*edge*(.84+2.5*lightAngle*lightAngle);
            // Preserve the dark troughs between illuminated cloud tops, even looking toward the moon.
            float skylight = clamp(.22+.52*lt+.18*h-.19*q, .14, .92);
            L *= mix(vec3(1.),vec3(.63,.76,.96)*skylight,arc);
            L += arc*edge*(auroraLow*.25+auroraHigh*.39);
            L *= 1.-.30*arc*smoothstep(1.2,4.2,max(L.r,max(L.g,L.b)));
            float sig = q*.030*(.42+.58*smoothstep(.19,.62,h));
            sig *= 1.-opening*.74*(1.-smoothstep(170.,680.,t));
            float tr = exp(-sig * dt);
            L = mix(L, skyAlongRay, airDepth(t, eye.y, p.y));
            sum += T * (1. - tr) * L; mean += t * T * (1. - tr); mw += T * (1. - tr);
            T *= tr; if (T < .012) { T = 0.; break; }
          }
        }
      }
      // Integrate the short layer under the cloud base in the existing
      // depth-aware pass. Samples above a point along the light ray share
      // the same shadow, making shafts stay anchored as the train moves.
      if(eye.y<340. && d.y<.75 && limit>38. && cosmic<.98) {
        float end=min(limit,1050.);
        if(d.y<-.002) end=min(end,eye.y/(-d.y));
        if(d.y>.002) end=min(end,max(0.,316.-eye.y)/d.y);
        vec3 source=normalize(mix(moonDir,vec3(-.78,.32,.63),dusk));
        float phaseLight=pow(max(0.,dot(d,source)),4.);
        float veil=0., scatter=0.;
        vec2 wind=clock*vec2(.0014,.00055);
        for(int i=0;i<4;i++){
          float s=(float(i)+.24+.52*n0)*.25;
          vec3 p=eye+d*end*s*s;
          float height=exp(-abs(p.y-57.)*.012);
          vec2 lightUV=p.xz+(280.-p.y)*source.xz/source.y;
          vec2 weather=textureLod(noiseMap,lightUV*.00092+wind,0.).rg;
          float shaft=smoothstep(.47,.69,weather.x*.78+weather.y*.34);
          float w=height*s*smoothstep(36.,156.,end*s*s);
          veil+=w;
          scatter+=w*shaft*shaft;
        }
        float span=.0005*end*(1.-smoothstep(226.,338.,eye.y))*(1.-cosmic)
          *(1.-smoothstep(.38,.75,d.y));
        float extinction=min(.27,veil*span*.27);
        vec3 light=mix(vec3(.34,.63,.94),vec3(.94,.40,.16),dusk);
        vec3 haze=light*(extinction*.39+span*scatter*(.27+phaseLight*1.38));
        sum = sum*(1.-extinction)+haze;
        // Follow nearby valley light with its own depth, avoiding a long trail
        // when the sky is several kilometres behind the haze.
        mean = mean*(1.-extinction)+end*.57*extinction;
        mw = mw*(1.-extinction)+extinction;
        T *= 1.-extinction;
      }
      vec4 cur = vec4(sum, T); float dist = mw > .002 ? mean / mw : min(limit, 4000.);
      // Reproject by the cloud's own distance.
      vec4 lp = lastView * vec4(eye + d * dist, 1.); vec2 luv = lp.xy / lp.w * .5 + .5;
      if (frame > 0. && lp.w > 0. && all(greaterThan(luv, vec2(0.))) && all(lessThan(luv, vec2(1.)))){
        vec4 old = texture(history, luv); float oz = texture(historyDepth, luv).g, cz = min(limit, 2e4);
        float keep = mix(.68,.90,smoothstep(70.,410.,dist)) * step(abs(oz - cz), max(60., cz * .16));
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
