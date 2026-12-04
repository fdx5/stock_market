import * as THREE from "three";

// The body of sea thrown up by the hit: a broad, heavy wall that climbs the
// rock under real gravity, hangs, tears into lace at the top and collapses.
// Layer 1 is a taller, more aerated sheet just behind the first.
export const SHEET_LIFE = 4.6;

export function impactSheet(cells: THREE.Texture, mobile: boolean, layer = 0) {
  const uniforms = {
    age: { value: 0 },
    strength: { value: 1 },
    seed: { value: 0 },
    layer: { value: layer },
    cells: { value: cells },
  };
  const material = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    vertexShader: `
      uniform float age, strength, seed, layer;
      varying vec2 sheetUV;
      varying vec3 surfacePoint;
      varying float sheetTime;
      // Real gravity in coast units: a tall body of water takes seconds to rise and fall.
      const float G = 3.4;
      void main() {
        sheetUV = uv;
        float x = uv.x * 2. - 1.;
        float v = uv.y;
        // Contact runs from the face around both shoulders.
        float t = max(0., age - .12 * abs(x) - .05 * (1. + sin(4. * x + seed)) - .10 * layer);
        sheetTime = t;
        float lobes = .70 + .08 * sin(5. * x + seed) + .05 * sin(11. * x - seed);
        float v0 = (3.1 + 1.8 * strength) * (lobes + .40 * (1. - x*x)) * mix(1., 1.08, layer);
        float lift = max(0., t * (v0 - .5 * G * t));
        // The base is fed from the sea; the upper water carries the momentum.
        float rise = pow(v, .82) * lift;
        // Thick at the foot, thinning and narrowing toward the top.
        float spread = (.25 + .45 * t) * v - 1.35 * v * v;
        // Heavy body: wraps the rock face, leans landward over it, lip overturns seaward.
        float roll = smoothstep(.55, 1., v);
        float angle = roll * (.9 + 1.6 * smoothstep(.4, 2.4, t));
        float curl = min(lift * .30, 1.3 + .5 * strength);
        vec3 p = vec3(x * (2.3 + .6 * layer + spread),
                      .02 + rise + curl * (sin(angle) - roll),
                      .80 * x*x + .55 * layer + v * (.55 + .45 * t) - curl * (1. - cos(angle)));
        // Billowing bulges move up through the mass.
        float billow = sin(6. * x + seed + 1.6 * t - 5. * v) * .30 + sin(13. * x - seed - 2.3 * t + 3. * v) * .14;
        p.z += v * billow * (.6 + .4 * t);
        p.x += v * .22 * sin(5. * v + seed + t);
        surfacePoint = (modelMatrix * vec4(p, 1.)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(surfacePoint, 1.);
      }`,
    fragmentShader: `
      uniform float age, seed, layer;
      uniform sampler2D cells;
      varying vec2 sheetUV;
      varying vec3 surfacePoint;
      varying float sheetTime;
      void main() {
        vec2 q = sheetUV * vec2(1.25,.62) + vec2(seed,-.10*age);
        vec3 bubble = texture2D(cells,q).rgb;
        vec3 fine = texture2D(cells,q*2.6+vec2(.31,.17)).rgb;
        float edge = smoothstep(0.,.13, min(sheetUV.x,1.-sheetUV.x));
        // The upper water tears into lace as the mass hangs and falls; the body stays solid.
        float tear = smoothstep(.40,.98,sheetUV.y) * smoothstep(.5,2.6,sheetTime) + .25*layer*sheetUV.y;
        float lace = bubble.g*.70 + fine.g*.30;
        float skin = mix(1., smoothstep(.10 + .40*tear,.30 + .40*tear,lace), smoothstep(.55,1.,tear + .25*sheetUV.y));
        float rim = smoothstep(.70,.98,sheetUV.y) * (.55 + .45*bubble.g);
        vec3 n = normalize(cross(dFdx(surfacePoint),dFdy(surfacePoint)));
        vec3 view = normalize(cameraPosition-surfacePoint);
        float glancing = pow(1.-clamp(abs(dot(n,view)),0.,1.),2.);
        n = faceforward(n, -view, n);
        float light = max(dot(n, normalize(vec3(.28,.64,-.72))), 0.);
        float fold = sin(3.14159 * sheetUV.y);
        // Thrown seawater is mostly entrained air: white-cyan above, dark green water low in the foot.
        float aeration = clamp(.30 + .55*sheetUV.y + rim + .20*fine.g + .30*tear + .20*layer - .35*(1.-sheetUV.y)*(1.-smoothstep(.0,.8,sheetTime)), 0., 1.);
        // Deep sea-green body, cyan where the water thins and glows.
        vec3 water = mix(vec3(.012,.11,.19), vec3(.04,.50,.78), clamp(.12 + .30*glancing + .30*light, 0., 1.));
        // Billow shading so the mass reads as a volume, not a pane of glass.
        float billow = .55 + .45 * (bubble.g - .5) + .35 * (light - .5);
        vec3 froth = mix(vec3(.06,.52,.82), mix(vec3(.30,.92,1.20), vec3(.80,1.08,1.28), fine.g), clamp(billow, 0., 1.)) * (.70 + .40*light);
        // Densest white at the centre of the wall; flanks thin to cyan-teal water.
        float centre = 1. - abs(sheetUV.x * 2. - 1.);
        float packed = smoothstep(.35, .95, centre) * (1. - .40 * smoothstep(.55, 1., sheetUV.y));
        aeration = clamp(aeration + .35 * packed - .30 * (1. - centre), 0., 1.);
        vec3 col = mix(water, froth, aeration);
        col = mix(col, vec3(.88,.98,1.06) * (.70 + .35*light), packed * .70);
        float alpha = edge * skin * (.62 + .36*smoothstep(.15,.85,centre)) * mix(1., .82, layer) * mix(1., .78, smoothstep(.55, 1., sheetUV.y))
                    * smoothstep(.02,.16,age) * (1.-smoothstep(3.3,4.6,age));
        if (alpha < .012) discard;
        gl_FragColor = vec4(col,clamp(alpha,0.,.98));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, mobile ? 40 : 80, mobile ? 18 : 36), material);
  mesh.visible = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = -5;
  return { mesh, uniforms };
}
