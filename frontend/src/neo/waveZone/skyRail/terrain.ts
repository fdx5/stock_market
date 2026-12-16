import { buildOutcrops } from "./outcrops";
import * as THREE from "three";
import { airGlsl, airUniforms } from "./air";
import { loadRailTexture, landGlsl, Patches, patchGlsl, type Land } from "./land";

/** Cinema-grade photorealistic alpine terrain:
 *  - Multi-scale craggy basalt strata + vertical cliff joints + mineral scree aprons
 *  - Translucent glacial blue-ice veins + wind-carved snow sastrugi ripples + diamond-dust sparkle
 *  - Rich 3-biome valley floor (emerald fjord moss, russet Nordic heather, golden alpine lichen)
 *  - Braided glacial snowmelt streams with darkened glossy wet-rock banks and rushing whitewater */
export const landLightGlsl = `
uniform sampler2D lightNear, lightFar, cover5;
vec3 bakedLight(vec2 p, float w){
  vec2 q = p - vec2(0., -1280.);
  vec3 a = texture(lightNear, q / 5120. + .5).rgb, b = texture(lightFar, q / 25600. + .5).rgb;
  return mix(b, a, w);
}
float cloudShade(vec3 p){
  vec2 q = p.xz + moonDir.xz / moonDir.y * (390. - p.y);
  float n = texture(noiseMap, q * .00019 + clock * vec2(.00042, .00012)).r * .7 + texture(noiseMap, q * .00083 + clock * vec2(.0009, 0.)).g * .3;
  return 1. - .62 * smoothstep(.66 - cover * .34, .78 - cover * .22, n) * smoothstep(420., 330., p.y);
}`;

export async function buildTerrain(scene: THREE.Scene, land: Land, mobile: boolean, manager: THREE.LoadingManager, signal: AbortSignal) {
  const loader = new THREE.TextureLoader(manager);
  const canopy = await loadRailTexture(loader, "/3d/wave-zone/finishes/headland-canopy.webp", signal);
  canopy.colorSpace = THREE.SRGBColorSpace;
  canopy.anisotropy = mobile ? 4 : 8;
  canopy.wrapS = canopy.wrapT = THREE.MirroredRepeatWrapping;
  const patches = new Patches(32, mobile ? 2.5 : 1.25, mobile ? 9 : 10, mobile ? 1.75 : 2.6, (x, z, size) => {
    const r = land.bounds(x, z, size);
    return r[1] < 8 ? null : r;   // open water
  });
  const drainage = { value: null as THREE.Texture | null };
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      ...airUniforms, heightNear: { value: land.heightNear }, heightFar: { value: land.heightFar },
      normalNear: { value: land.normalNear }, normalFar: { value: land.normalFar },
      lightNear: { value: land.lightNear }, lightFar: { value: land.lightFar }, cover5: { value: land.cover },
      surfaces: { value: land.surfaces },
      canopy: { value: canopy }, drainage,
    },
    vertexShader: `precision highp float; precision highp int;
      ${airGlsl}${landGlsl}${patchGlsl}
      out vec3 wp;
      void main(){
        vec2 p = patch4.xy + position.xz * patch4.z;
        p = patchPoint(eye.y - groundAt(p));
        wp = vec3(p.x, groundAt(p), p.y);
        float close = 1. - smoothstep(140., 460., length(wp - eye));
        if (close > 0.) wp.y += close * ((textureLod(noiseMap, p * .031, 0.).b - .5) * 2.8 + (textureLod(noiseMap, p * .0093, 0.).b - .5) * 2.4) * smoothstep(.5, 6., wp.y);
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.);
      }`,
    fragmentShader: `precision highp float;
      ${airGlsl}${landLightGlsl}
      uniform sampler2D normalNear, normalFar, canopy, drainage; uniform mediump sampler2DArray surfaces;
      in vec3 wp; out vec4 o;
      vec3 unpackN(vec2 e){ vec2 n = e * 2. - 1.; return vec3(n.x, sqrt(max(.02, 1. - dot(n, n))), n.y); }
      struct Skin { vec3 n; float lum, h; };
      Skin lay(float layer, vec3 p, vec3 w, float k){
        Skin s; s.n = vec3(0.); s.lum = s.h = 0.;
        float lo = min(w.x, min(w.y, w.z)); vec3 q = max(w - lo, 0.); q /= max(.00001,q.x + q.y + q.z);
        if (q.x > .01){ vec4 t = texture(surfaces, vec3(p.zy / k, layer)); vec2 n = t.xy * 2. - 1.; s.n += vec3(0., n.y, n.x) * q.x; s.lum += t.z * q.x; s.h += t.w * q.x; }
        if (q.y > .01){ vec4 t = texture(surfaces, vec3(p.xz / k, layer)); vec2 n = t.xy * 2. - 1.; s.n += vec3(n.x, 0., n.y) * q.y; s.lum += t.z * q.y; s.h += t.w * q.y; }
        if (q.z > .01){ vec4 t = texture(surfaces, vec3(p.xy / k, layer)); vec2 n = t.xy * 2. - 1.; s.n += vec3(n.x, n.y, 0.) * q.z; s.lum += t.z * q.z; s.h += t.w * q.z; }
        return s;
      }
      Skin blend(Skin a, Skin b, float t){ a.n = mix(a.n, b.n, t); a.lum = mix(a.lum, b.lum, t); a.h = mix(a.h, b.h, t); return a; }
      void main(){
        if (wp.y < -9.) discard;
        float dist = length(wp - eye);
        vec2 q = wp.xz - vec2(0., -1280.); vec2 a2 = abs(q);
        float w = 1. - smoothstep(2380., 2530., max(a2.x, a2.y));
        vec3 en = texture(normalNear, q / 5120. + .5).rgb, ef = texture(normalFar, q / 25600. + .5).rgb;
        vec3 e = mix(ef, en, w), N = unpackN(e.rg), L = bakedLight(wp.xz, w);
        vec3 cov = texture(cover5, q / 5120. + .5).rgb * w;
        vec4 big = texture(noiseMap, wp.xz * .0021), mid = texture(noiseMap, wp.xz * .017 + wp.y * .006), fine = texture(noiseMap, wp.xz * .11 + wp.y * .037);
        if (w < 1.){ vec2 fp = wp.xz * .0011; vec4 a0 = texture(noiseMap, fp), a1 = texture(noiseMap, fp * 2.7 + .3); vec2 k = (a0.rg - .5) * 1.9 + (a1.rg - .5) * 1.3; N = normalize(N + vec3(k.x, 0., k.y) * (1. - w)); }
        vec3 tw = pow(abs(N), vec3(4.)); tw /= tw.x + tw.y + tw.z;
        float steep = 1. - N.y;
        float closeUp = 1. - smoothstep(80., 340., dist), midway = 1. - smoothstep(750., 2800., dist);

        // Multi-scale Norwegian basalt cliff faces + craggy geological strata & vertical columnar fractures!
        vec3 p2 = vec3(wp.x * .82 + wp.z * .57, wp.y + wp.x * .13, wp.z * .82 - wp.x * .57) + 71.; vec3 t2 = tw;
        float swap = smoothstep(.40, .60, big.g + (mid.r - .5) * .3);
        // Skip secondary projections once the blend reaches either endpoint.
        Skin wall=Skin(vec3(0.),0.,0.), bed=wall;
        if(swap<1.){
          wall=lay(0.,wp,tw,210.);
          bed=lay(0.,wp.zyx*vec3(1.,1.,-1.),tw.zyx,46.);
        }
        if(swap>0.){
          wall=blend(wall,lay(0.,p2,t2,152.),swap);
          bed=blend(bed,lay(0.,p2,t2,34.),swap);
        }
        Skin slab = lay(1., vec3(wp.x, wp.y, wp.z), tw, 54.);
        Skin face = lay(2., wp, tw, 6.2);

        // Geological sedimentary strata bands & vertical cliff jointing so sheer rock faces look sculpted & sharp!
        // Anchor the rock joints to world coordinates. Multiplying a changing
        // surface normal by world position made stripes swim across steep slopes.
        vec2 jointUV = mat2(.8,.6,-.6,.8)*wp.xz + (big.rg-.5)*8. + (mid.rg-.5)*1.4;
        float along = jointUV.x + .31*jointUV.y;
        float strataWave = sin((wp.y+big.r*24.+mid.g*3.2+wp.x*.074-wp.z*.045)*.28);
        float cliff = smoothstep(.24,.62,steep);
        float strataBand = smoothstep(-.35,.65,strataWave)*cliff;
        vec2 joint = texture(noiseMap,jointUV*.003+wp.y*.00031).rg;
        vec2 fault = abs(fract(jointUV*vec2(.058,.083)+joint*1.6)-.5);
        float jointCrack = (1.-smoothstep(.008,.08,min(fault.x,fault.y)))*cliff*midway;
        float seam = (1.-smoothstep(.008,.097,abs(strataWave+.69)))*cliff*midway;
        float lum = wall.lum * .40 + mix(bed.lum, slab.lum, smoothstep(.45, .2, steep)) * .42 * (.35 + .65 * midway) + (1. - midway) * .12 + mix(.10, face.lum * .26, closeUp);
        float hgt = wall.h * .35 + mix(bed.h, slab.h, smoothstep(.45, .2, steep)) * .45 + face.h * .2;
        vec3 g = wall.n * 1.38 + mix(bed.n, slab.n * 1.45, smoothstep(.45, .2, steep)) * 1.18 * mix(.48, 1., midway) + face.n * 1.28 * closeUp;
        // Sharpen geological strata ledges & micro-granite crags up close!
        g.y += strataWave * .26 * smoothstep(.26, .68, steep) * midway;
        if (closeUp > .01) g += vec3(fine.r - .5, (fine.g - .5) * .45, fine.b - .5) * .56 * closeUp;
        vec3 rockN = normalize(N + g);

        // Deep dramatic alpine basalt & slate palette: dark fractured crevices, warm iron-granite veins, cool frost ledges!
        vec3 rock = mix(vec3(.012, .017, .028), vec3(.175, .184, .210), smoothstep(.14, .88, lum));
        rock = mix(rock, rock * vec3(1.34, .95, .72), smoothstep(.45, .78, big.b * .5 + mid.g * .5) * .56);
        rock = mix(rock * .72, rock * vec3(1.12, 1.15, 1.24), strataBand * .52);
        rock *= 1.-jointCrack*.47-seam*.28;
        // Pale quartz ledges and copper oxide caught in pockets below the snowline.
        float ore = smoothstep(.49,.75,big.b*.42+mid.r*.38+fine.g*.2)*cliff;
        rock += vec3(.080,.041,.013)*ore*(1.-jointCrack);
        rock += vec3(.048,.063,.072)*seam*smoothstep(.45,.72,mid.b);
        float cavity=1.-smoothstep(.15,.61,hgt);
        rock *= .52+.72*(1.-cavity);
        rock *= 1.-.24*cavity*midway;
        rock *= mix(vec3(1.),vec3(1.17,1.05,.87),smoothstep(.54,.78,big.r+.14*mid.b)*cliff);

        // Tall faces weather in dark mineral water-runoff streaks
        float streak = texture(noiseMap, vec2(along * .021, wp.y * .0016 + big.r * .3)).r * .65 + texture(noiseMap, vec2(along * .083 + .3, wp.y * .0055)).g * .35;
        rock *= mix(1., mix(.28, 1.16, smoothstep(.26, .74, streak)), smoothstep(.38, .82, steep)) * mix(1., .64, smoothstep(.52, .9, steep));

        // Snowfields + translucent turquoise glacial blue-ice veins on high steep cirques!
        float ledge = normalize(N + wall.n * 1.25 + bed.n * .85 * midway).y;
        float lie = (wp.y - 84. - 200. * (big.r - .32)) / 230. + (mid.r - .5) * .8 - (.74 - ledge) * 2.3 + (.5 - hgt) * .95 + (e.b - .5) * -1.2;
        float snow = smoothstep(.02, .20 + .25 * (1. - midway), lie);
        snow = max(snow, smoothstep(.22, .62, (wp.y - 380.) / 700. + .40 - (.86 - ledge) * 2.3 + (.5 - hgt) * 1.1 + (big.b - .5) * .5));
        float glacialIce = smoothstep(135., 280., wp.y) * smoothstep(.26, .58, steep) * smoothstep(.78, .48, steep) * smoothstep(.42, .74, big.b * .55 + mid.r * .45) * (1. - snow * .55);
        Skin drift = Skin(vec3(0.),.6,0.);
        if(closeUp>0.) drift=lay(3.,wp,tw,8.2);
        // Wind-carved sastrugi snow ripples giving crisp directional texture across wide white slopes
        float sastrugi = sin(wp.x * .22 + wp.z * .14 + mid.b * 5.2) * .5 + .5;
        vec3 snowC = vec3(.86, .93, 1.03) * (.80 + .28 * mix(.6, drift.lum, closeUp)) * (.86 + .18 * big.b) * (.94 + .08 * sastrugi);
        vec3 iceC = mix(vec3(.12, .44, .66), vec3(.42, .80, .96), mid.g * .6 + fine.b * .4);

        // Ridges of wind-packed snow break into strips of translucent blue ice.
        // Disturb the phase in world space to keep the strata stable on a banked turn.
        float cirque = smoothstep(122.,232.,wp.y)*snow*midway;
        vec2 traverse = vec2(.80*wp.x+.60*wp.z,.80*wp.z-.60*wp.x);
        float shear = traverse.y*.057+wp.y*.042+big.g*4.7+mid.r*.62+fine.g*.082;
        float fold = abs(fract(shear)-.5);
        float widthAA = max(.007,fwidth(shear));
        float channel = (1.-smoothstep(.028,.067+widthAA,fold))*(1.-smoothstep(.12,.43,widthAA));
        float exposed = smoothstep(.39,.67,.54*big.g+.32*mid.r+.14*e.b);
        float blue = exposed*cirque*(.65*channel+.35*smoothstep(.11,.46,steep));
        snowC = mix(snowC,vec3(.10,.51,.68)*(.72+.48*fine.g),blue);
        snowC *= 1.+cirque*(.17*(sastrugi-.5)+.26*(drift.lum-.5)*closeUp-.25*channel*exposed);
        // Rich 3-biome Nordic valley landscaping: deep emerald fjord moss, russet-copper alpine heather, golden tundra lichen & basalt scree!
        float green = smoothstep(.62, .26, steep) * smoothstep(1.2, 5.5, wp.y) * smoothstep(.76, .34, slab.lum + (mid.g - .5) * .38);
        vec3 emeraldMoss = mix(vec3(.020, .060, .042), vec3(.084, .148, .082), mid.b * .58 + fine.b * .42);
        vec3 russetHeather = mix(vec3(.076, .046, .028), vec3(.165, .094, .046), mid.r * .62 + fine.g * .38);
        vec3 goldenLichen = mix(vec3(.085, .082, .036), vec3(.178, .152, .064), fine.b);
        vec3 biome = mix(emeraldMoss, russetHeather, smoothstep(.44, .74, big.g * .65 + mid.r * .35) * .72);
        biome = mix(biome, goldenLichen, smoothstep(.56, .84, big.b * .5 + fine.r * .5) * smoothstep(60., 180., wp.y) * .62);
        biome *= (.74 + .54 * slab.h);
        vec3 col = mix(rock, biome, green * smoothstep(320., 130., wp.y + (mid.r - .5) * 140.) * .96);

        vec3 leaf = texture(canopy, wp.xz * .0115).rgb * texture(canopy, wp.xz * .0031 + .37).rgb * 3.4;
        float wood = smoothstep(.16, .60, cov.r + (mid.b - .5) * .35) * (1. - .52 * snow);
        col = mix(col, vec3(.022, .058, .046) + leaf * vec3(.28, .54, .46), wood);

        vec3 snowRippleN = vec3(cos(wp.x * .22 + wp.z * .14 + mid.b * 5.2) * .12, 0., sin(wp.x * .22 + wp.z * .14 + mid.b * 5.2) * .08) * closeUp;
        vec3 soft = normalize(N + g * .22 + (drift.n * .36 * closeUp) + wall.n * .36 + snowRippleN);
        vec3 n = normalize(mix(rockN, soft, max(snow, green * .45)));
        n = normalize(n + wood * vec3(fine.r - .5, 0., fine.g - .5) * 1.65);

        snow *= 1. - wood * .80;
        col = mix(col, iceC, glacialIce * .82);
        col = mix(col, snowC, snow);

        // Photorealistic glacial snowmelt streams & braided mountain cascades with wet darkened rock banks!
        float runoff = texture(drainage,q / 5120. + .5).r*w;
        float streamField = max(L.b,runoff) + (fine.r - .5) * .28 + (mid.b - .5) * .18;
        float run = smoothstep(.11, .50, streamField) * smoothstep(5800., 650., dist) * w;
        float bankWet = max(smoothstep(.04,.32,runoff),smoothstep(.05,.22,streamField)) *
          (1.-run*.58)*(1.-smoothstep(360.,3400.,dist))*w;
        col *= mix(1., .40, bankWet);
        float froth = 0., streamGlint = 0.;
        if (run > .01){
          float across = wp.x*.82-wp.z*.57+(mid.g-.5)*2.;
          float flowY = wp.y + clock*6.2;
          float t0 = texture(noiseMap, vec2(across * .12, flowY * .028)).b;
          float t1 = texture(noiseMap, vec2(across * .32 + .4, flowY * .068)).b;
          float t2 = texture(noiseMap, vec2(across * .68 + .17, flowY * .125)).a;
          float rapids = t0 * .46 + t1 * .38 + t2 * .30;
          froth = smoothstep(.30,.68,rapids)*max(smoothstep(.015,.22,steep),runoff*.94)*run;
          froth = max(froth,runoff*(.36+.48*t1));
          col = mix(col, mix(vec3(.010, .068, .092), vec3(.038, .165, .205), t0), run * .92);
          streamGlint = smoothstep(.56, .90, t1 * t2 * 1.75) * run * smoothstep(1400., 70., dist);
        }

        // Glossy wet intertidal coastal basalt rim
        float wet = max(.64*bankWet,1.-smoothstep(.4,3.6,wp.y+(mid.b-.5)*2.4));
        col *= mix(1., .32, wet);

        float shade = L.r * cloudShade(wp);
        float nl = max(0., dot(n, moonDir));
        vec3 V = normalize(eye - wp), H = normalize(V + moonDir);
        float nh = max(0., dot(n, H));
        float ao = L.g * (.58 + .82 * e.b) * mix(.50 + .68 * hgt, 1., snow * .72);
        vec3 lit = keyLight * nl * shade * 1.68 + skyLight(n) * ao * 1.88;
        // Cool glacial cyan subsurface scattering in shadowed snow & ice, warm horizon bounce at dusk
        lit += mix(vec3(.05, .12, .24), vec3(.16, .09, .06), dusk) * max(snow, glacialIce) * ao * (1. - nl) * .92;
        lit += keyLight * .06 * ao * (1. - nl);
        vec3 light = col * lit;

        // Sharp specular sheen on wet basalt, glacial blue-ice veins, and wind-packed snow crust
        float rockSpec = pow(nh, mix(22., 96., max(wet, glacialIce))) * (.09 + .46 * wet + .38 * glacialIce + .22 * run) * (1. - snow * .72);
        float snowGlint = snow * pow(nh, 46.) * .18;
        light += keyLight * shade * (rockSpec + snowGlint);
        light += snow * keyLight * pow(max(0., 1. - dot(n, V)), 3.0) * .055 * ao;
        // Crystalline diamond-dust ice sparkles on moonlit snow up close
        if (dist < 480.) {
          float sp = fract(sin(dot(floor(wp.xz * 7.5), vec2(12.98, 78.23))) * 43758.5);
          light += snow * shade * step(.9962, sp) * keyLight * 3.1 * (1. - dist / 480.) * (.5 + .5 * sin(clock * 3.4 + sp * 900.));
        }
        light += col * vec3(5.6, 2.5, .78) * cov.b * cov.b * .38;
        light += vec3(.02, .62, .72) * tide * .28 * exp(-max(wp.y, 0.) * .80) * (.35 + mid.b) * w;
        light = mix(light, vec3(.82, .96, 1.0) * (keyLight * (.38 + .60 * nl) * shade + skyLight(n) * 1.95) * 1.28 + vec3(.008, .10, .12), froth * .94);
        light += keyLight * shade * streamGlint * 2.2;
        wet = max(max(max(wet, bankWet * .70), glacialIce * .65), run * .90 * (1. - froth * .82));
        vec3 r = reflect(-V, n);
        light += wet * airColor(normalize(vec3(r.x, abs(r.y), r.z))) * .28 * ao;
        // The metropolis climbs the hills around its towers: lit roofs, glowing lanes, a whole lower city.
        {
          vec2 cp = wp.xz - vec2(812., -1785.); float cr = length(cp);
          float urb = smoothstep(720., 430., cr + (mid.r - .5) * 160.) * smoothstep(.92, .55, steep) * step(2.5, wp.y);
          if (urb > .001){
            float a = .42; vec2 g = mat2(cos(a), sin(a), -sin(a), cos(a)) * cp / 15.;
            vec2 cell = floor(g), f = fract(g); float hsh = fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5);
            float edge = min(min(f.x, 1. - f.x), min(f.y, 1. - f.y)), aa = clamp(1. - fwidth(g.x) * 2.2, 0., 1.);
            float street = smoothstep(.09, .035, edge) * aa + .14 * (1. - aa);
            vec3 roof = mix(vec3(.016, .020, .028), vec3(.055, .060, .072), hsh) * (keyLight * .5 * nl + skyLight(N) * 1.2);
            light = mix(light, roof, urb * .94);
            vec2 wg = g * 5., wf = fract(wg); float wh = fract(sin(dot(floor(wg), vec2(41.3, 289.1))) * 15731.7);
            float pane = step(.2, wf.x) * step(wf.x, .8) * step(.25, wf.y) * step(wf.y, .75) * step(.58, wh), aw = clamp(1. - fwidth(wg.x) * 1.6, 0., 1.);
            float on = mix(.17, pane, aw) * (1. - street) * (.75 + .25 * sin(clock * .6 + wh * 60.));
            vec3 wcol = mix(vec3(1., .64, .30), vec3(.30, .86, 1.), step(.68, hsh));
            light += wcol * on * urb * 1.25;
            float flow = texture(noiseMap, vec2(dot(cp, vec2(.012, .004)) - clock * .05, hsh)).b;
            light += vec3(.16, .82, 1.) * street * urb * (.12 + .42 * smoothstep(.5, .8, flow));
          }
        }
        // Separate distant ranges with valley haze. The ridge line
        // catches grazing light above it as the train climbs.
        vec3 distant = throughAir(light, wp);
        float valley = smoothstep(320.,2500.,dist) *
          (1.-smoothstep(40.,365.,wp.y+110.*(mid.g-.5)));
        vec3 haze = mix(vec3(.092,.208,.35),vec3(.48,.21,.20),dusk);
        distant = mix(distant,haze,valley*(.30+.18*smoothstep(120.,485.,eye.y)));
        // Wind carries shallow veils across separate benches of the valley.
        // Limit their optical depth so the track and the foreground stay clear.
        float fogMask=smoothstep(68.,504.,dist)*(1.-smoothstep(2350.,5400.,dist))*
          (1.-smoothstep(188.,362.,wp.y))*(1.-cosmic);
        if(fogMask>.005){
          vec2 driftUV=wp.xz*.0014+clock*vec2(.0021,.00072);
          float eddy=texture(noiseMap,driftUV).r;
          float band=wp.y-36.-(eddy-.48)*99.-(big.g-.5)*47.;
          float spray=exp(-abs(band)*.052)+.63*exp(-abs(band-89.)*.059);
          vec3 frost=mix(vec3(.23,.54,.86),vec3(.96,.43,.24),dusk);
          distant=mix(distant,frost,fogMask*spray*(.11+.26*eddy));
        }
        // A low rose-coloured secondary light picks out west-facing snow ridges.
        float grazing=max(0.,dot(n,normalize(vec3(-.87,.22,.43))));
        float alpine=smoothstep(90.,305.,wp.y)*(.36+.64*L.g)*grazing;
        distant+=mix(vec3(.32,.13,.12),vec3(.64,.23,.058),dusk)*alpine*(.15+snow*.82);
        float rim = snow * pow(1.-max(0.,dot(V,n)),3.) * smoothstep(.05,.68,nl);
        distant += mix(vec3(.42,.67,1.),vec3(1.,.57,.32),dusk)*rim*.29*shade;
        o = vec4(distant, 1.);
      }`,
  });
  const mesh = new THREE.Mesh(patches.geometry, material);
  mesh.frustumCulled = false;
  mesh.name = "Sky Rail mountains";
  scene.add(mesh);
  const outcrops = buildOutcrops(scene,land);
  return {
    drainage,
    select(eye: THREE.Vector3, f: THREE.Frustum) { patches.select(eye,f); outcrops.select(f); },
    get patches() { return patches.count; },
    dispose() { outcrops.dispose(); scene.remove(mesh); material.dispose(); canopy.dispose(); patches.dispose(); },
  };
}
