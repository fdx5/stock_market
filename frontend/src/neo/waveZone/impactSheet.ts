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
        float t = max(0., age - .14 * abs(x) - .05 * (1. + sin(4. * x + seed)));
        float rim = .60 + .17 * sin(9. * x + seed) + .10 * sin(17. * x - seed);
        float velocity = (4.2 + 4.5 * strength) * (rim + .34 * (1. - x*x));
        float lift = max(0., t * (velocity - 4.5 * t));
        float v = uv.y;
        vec3 p = vec3(x * (1.55 + v * (.6 + 1.7*t)),
                      .02 + v * lift,
                      .66 * x*x + v * (.52 + 1.35*t) - .90 * v*v*v);
        p.z += v * (.23 * sin(8.*x + seed + 2.*t) + .13 * sin(16.*x - 3.*t));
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
        vec3 water = mix(vec3(.045,.22,.29),vec3(.41,.64,.71),glancing);
        vec3 col = mix(water,vec3(.83,.96,1.),clamp(rim + bubble.r*.38,0.,1.));
        float alpha = edge * skin * (.30 + glancing*.29 + rim*.34)
                    * smoothstep(.02,.20,age) * (1.-smoothstep(.75,1.75,age));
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
