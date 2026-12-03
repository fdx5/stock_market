import * as THREE from "three";

// A coherent front lasts only for the first part of an impact. Spray particles
// continue on ballistic paths after the thinning sheet breaks into fingers.
export function impactSheet(cells: THREE.Texture, mobile: boolean) {
  const uniforms = {
    age: { value: 0 },
    strength: { value: 1 },
    seed: { value: 0 },
    cells: { value: cells },
  };
  const material = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    vertexShader: `
      uniform float age, strength, seed;
      varying vec2 sheetUV;
      varying vec3 surfacePoint;
      void main() {
        sheetUV = uv;
        float x = uv.x * 2. - 1.;
        float t = max(0., age - .17 * abs(x) - .055 * (1. + sin(4. * x + seed)));
        float rim = .60 + .17 * sin(9. * x + seed) + .10 * sin(17. * x - seed);
        float velocity = (4.8 + 5.0 * strength) * (rim + .42 * (1. - x*x));
        float lift = max(0., t * (velocity - 4.5 * t));
        float v = uv.y;
        // The foot wraps the rock. Only the upper lip overturns toward the sea.
        float roll = smoothstep(.48, 1., v);
        float angle = roll * (1.1 + 1.55 * smoothstep(.16, .94, t));
        float curl = min(lift * .44, .92 + .38 * strength);
        vec3 p = vec3(x * (1.78 + v * (.54 + 1.65*t)),
                      .02 + v * lift + curl * (sin(angle) - roll),
                      .96 * x*x + v * (.54 + .60*t) - curl * (1. - cos(angle)));
        p.z += v * (.30 * sin(8.*x + seed + 2.*t) + .14 * sin(16.*x - 3.*t));
        surfacePoint = (modelMatrix * vec4(p, 1.)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(surfacePoint, 1.);
      }`,
    fragmentShader: `
      uniform float age, seed;
      uniform sampler2D cells;
      varying vec2 sheetUV;
      varying vec3 surfacePoint;
      void main() {
        vec2 q = sheetUV * vec2(.82,.45) + vec2(seed,.10*age);
        vec3 bubble = texture2D(cells,q).rgb;
        float edge = smoothstep(0.,.15, min(sheetUV.x,1.-sheetUV.x));
        float tear = smoothstep(.18,.89,sheetUV.y) * smoothstep(.20,1.40,age);
        float skin = smoothstep(.14 + .48*tear,.30 + .48*tear,bubble.g + .25*bubble.r);
        float rim = smoothstep(.78,.99,sheetUV.y) * (.38 + .62*bubble.r);
        vec3 n = normalize(cross(dFdx(surfacePoint),dFdy(surfacePoint)));
        vec3 view = normalize(cameraPosition-surfacePoint);
        float glancing = pow(1.-clamp(abs(dot(n,view)),0.,1.),2.);
        n = faceforward(n, -view, n);
        float light = max(dot(n, normalize(vec3(.28,.64,-.72))), 0.);
        float fold = sin(3.14159 * sheetUV.y);
        float aeration = clamp(rim + .48*bubble.r + .28*tear, 0., 1.);
        vec3 water = mix(vec3(.035,.14,.19),vec3(.35,.57,.64),
                         clamp(.16 + .49*glancing + .42*light - .17*fold, 0., 1.));
        vec3 col = mix(water, vec3(.82,.92,.96)*(.64 + .45*light), aeration);
        float alpha = edge * skin * (.30 + .26*fold + glancing*.19 + rim*.32)
                    * smoothstep(.02,.18,age) * (1.-smoothstep(.84,1.75,age));
        if (alpha < .012) discard;
        gl_FragColor = vec4(col,alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, mobile ? 32 : 64, mobile ? 9 : 16), material);
  mesh.visible = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = -5;
  return { mesh, uniforms };
}
