import * as THREE from "three";

/**
 * The swell that hits a reef. A solitary hump of sea rises out of the bay,
 * shoals as it nears the rock, its face steepening and pitching forward with
 * a cyan-lit crest, and slams into the face at `approach` seconds. After the
 * hit the remains surge on around the rock and drain away.
 *
 * Local frame matches the spray: x along the rock, -z toward the open sea.
 */
export const SWELL_APPROACH = 1.65;

export function reefSwell(cells: THREE.Texture, moon: THREE.Vector3, mobile: boolean) {
  const uniforms = {
    age: { value: 99 },
    strength: { value: 1 },
    seed: { value: 0 },
    approach: { value: SWELL_APPROACH },
    cells: { value: cells },
    moon: { value: moon },
  };
  const material = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
    vertexShader: `
      uniform float age, strength, seed, approach;
      varying vec2 swellUV;
      varying vec3 surfacePoint;
      varying float height, crestNear, frontSide;
      const float HALF_W = 7.5;
      const float START = -15.;
      void main() {
        swellUV = uv;
        float x = (uv.x * 2. - 1.) * HALF_W;
        float z = mix(START - 4., 4.5, uv.y);
        float tau = age / approach;
        // Shoaling: the hump slows and grows as it reaches the reef.
        float travel = 1. - pow(1. - clamp(tau, 0., 1.), 1.55);
        float crestZ = mix(START, -.35, travel) + max(0., tau - 1.) * 2.6 - .045 * x * x;
        float grow = mix(.30, 1., pow(clamp(tau, 0., 1.), 1.35));
        float after = exp(-max(0., age - approach) * 3.2);
        float H = (1.75 + .85 * strength) * grow * after
                * (.84 + .10 * sin(.9 * x + seed) + .06 * sin(2.3 * x - seed));
        float across = exp(-pow(x / (HALF_W * .62), 2.));
        // Long gentle back, short steep front that steepens on approach.
        float d = z - crestZ;
        float front = mix(1.35, .62, travel);
        float back = 3.4;
        float shape = d > 0. ? exp(-pow(d / front, 2.)) : exp(-pow(-d / back, 1.6));
        float h = H * shape * across;
        // The upper face pitches toward the rock just before the hit.
        float pitch = smoothstep(.55, 1., tau) * after * 1.25;
        float top = h / max(H, .01);
        vec3 p = vec3(x, -.06 + h, z + pitch * top * top * smoothstep(-.6, .8, -d));
        height = h;
        crestNear = top;
        frontSide = smoothstep(-.4, .5, d);
        surfacePoint = (modelMatrix * vec4(p, 1.)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(surfacePoint, 1.);
      }`,
    fragmentShader: `
      uniform float age, seed;
      uniform sampler2D cells;
      uniform vec3 moon;
      varying vec2 swellUV;
      varying vec3 surfacePoint;
      varying float height, crestNear, frontSide;
      void main() {
        float body = smoothstep(.05, .42, height);
        float edge = smoothstep(0., .18, min(swellUV.x, 1. - swellUV.x));
        if (body * edge < .01) discard;
        vec3 n = normalize(cross(dFdx(surfacePoint), dFdy(surfacePoint)));
        vec3 view = normalize(cameraPosition - surfacePoint);
        n = faceforward(n, -view, n);
        float glancing = pow(1. - clamp(abs(dot(n, view)), 0., 1.), 2.);
        float moonLit = max(dot(n, normalize(moon + vec3(0., .4, 0.))), 0.);
        // Thin water near the crest glows cyan when backlit; the belly stays deep.
        float thin = smoothstep(.45, .95, crestNear);
        vec3 deep = vec3(.010, .085, .15);
        vec3 glow = vec3(.03, .62, .92);
        vec3 col = mix(deep, glow, clamp(.18 * glancing + .55 * thin * (.5 + .5 * frontSide) + .22 * moonLit, 0., 1.));
        col += vec3(.30, .55, .70) * pow(max(dot(reflect(-view, n), normalize(moon)), 0.), 40.) * .8;
        // Foam: a torn lip on the crest, streaks spilling down the back.
        vec2 q = vec2(swellUV.x * 3.1, swellUV.y * 1.7) + vec2(seed, -.22 * age);
        vec3 b = texture2D(cells, q).rgb;
        vec3 b2 = texture2D(cells, q * 2.3 + .37).rgb;
        float lip = smoothstep(.78, .97, crestNear) * smoothstep(.25, .75, b.g * .7 + b2.g * .5);
        float streak = smoothstep(.55, .95, crestNear) * (1. - frontSide) * smoothstep(.45, .85, b2.g);
        float foam = clamp(lip + .6 * streak, 0., 1.);
        col = mix(col, vec3(.42, 1.02, 1.30) * (.62 + .38 * moonLit), foam * .92);
        float alpha = body * edge * (.80 + .18 * glancing);
        gl_FragColor = vec4(col, clamp(alpha, 0., .97));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, mobile ? 48 : 96, mobile ? 40 : 80), material);
  mesh.visible = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = -6;
  return { mesh, uniforms };
}
