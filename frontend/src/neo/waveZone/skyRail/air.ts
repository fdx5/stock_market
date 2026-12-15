import * as THREE from "three";
import { chapters, gateIn, gateOut, routeLength } from "./route";

/** One air for everything outside the car: sky, sea, rock, cloud and fog read the same uniforms, which
 * ease from chapter to chapter as the train moves. */
export const moonDirection = new THREE.Vector3(.46, .40, -.78).normalize();

type Air = {
  zenith: number[]; horizon: number[]; glow: number[]; key: number[]; fill: number[];
  aurora: number; low: number[]; high: number[];
  stars: number; cosmic: number; fog: number; cover: number; tide: number; plate: number; dusk: number;
};
const night: Air = {
  zenith: [.004, .016, .064], horizon: [.055, .108, .240], glow: [.34, .145, .240], key: [.82, .98, 1.38], fill: [.080, .155, .29],
  aurora: 1.45, low: [.04, 1.05, .72], high: [.46, .18, 1.08],
  stars: 1.25, cosmic: 0, fog: .000115, cover: -1.5, tide: 1.35, plate: 1, dusk: 0,
};
const key = (o: Partial<Air>): Air => ({ ...night, ...o });
const at = (id: string) => chapters.find(c => c.id === id)!.s;
const table: [number, Air][] = [
  [0, key({})],
  [at("headland"), key({ aurora: .9, cover: -1.2 })],
  [at("fjord"), key({ aurora: 1.05, horizon: [.050, .130, .235], glow: [.20, .15, .26], fog: .00017, cover: -.35, tide: 1.35 })],
  [at("summit"), key({ aurora: 1.35, plate: .9, glow: [.16, .14, .30], fog: .00013, cover: .46 })],
  [at("clouds"), key({ aurora: 2.1, plate: .55, low: [.05, 1.05, .72], high: [.52, .16, 1.05], horizon: [.075, .145, .30], glow: [.24, .13, .34], fog: .00007, cover: .64, stars: 1.25, fill: [.10, .18, .31] })],
  [gateIn - 140, key({ aurora: 2.3, plate: .40, low: [.06, 1.05, .80], high: [.70, .18, 1.1], horizon: [.085, .150, .32], glow: [.26, .13, .40], fog: .00006, cover: .68, stars: 1.3, fill: [.10, .18, .32] })],
  // Beyond the gate: smooth cinematic crossfade into a violet nebula sky with a ringed world.
  [gateIn + 140, key({ zenith: [.052, .016, .120], horizon: [.30, .105, .42], glow: [.56, .21, .38], key: [1.15, .86, 1.45], fill: [.18, .11, .32],
    aurora: .52, low: [.95, .22, .85], high: [.18, .52, 1.2], stars: 1.7, cosmic: 1, plate: 0, fog: .00006, cover: .70 })],
  [gateOut - 140, key({ zenith: [.034, .022, .140], horizon: [.22, .145, .48], glow: [.48, .24, .46], key: [1.05, .95, 1.50], fill: [.15, .13, .34],
    aurora: .68, low: [.22, .62, 1.1], high: [1.0, .24, .85], stars: 1.6, cosmic: 1, plate: 0, fog: .00006, cover: .66 })],
  // And smoothly out of it into a long rose-gold evening over the metropolis.
  [gateOut + 140, key({ zenith: [.026, .050, .130], horizon: [.42, .235, .26], glow: [1.75, .66, .26], key: [1.38, 1.02, .92], fill: [.20, .165, .23],
    aurora: .55, low: [.10, .62, .62], high: [.72, .26, .62], stars: .75, plate: .70, dusk: 1, fog: .00006, cover: .30 })],
  [at("city") + 900, key({ zenith: [.009, .021, .092], horizon: [.105, .080, .19], glow: [.74, .19, .23], key: [1.25, 1.02, 1.0], fill: [.17, .155, .25],
    aurora: .7, low: [.10, .70, .64], high: [.66, .26, .70], stars: 1.18, plate: .76, dusk: .72, fog: .00007, cover: 0 })],
  [at("harbour"), key({ zenith: [.018, .042, .118], horizon: [.22, .170, .27], glow: [1.15, .42, .28], key: [1.05, .98, 1.10], fill: [.14, .155, .25],
    aurora: .8, low: [.08, .82, .66], high: [.52, .22, .82], stars: .8, plate: .8, dusk: .55, fog: .00012, cover: -.1, tide: 1.5 })],
  [at("bay"), key({ aurora: 1.6, glow: [.55, .24, .30], tide: 2.2, low: [.05, 1.0, .70], high: [.42, .18, 1.0], cover: -.9, dusk: .12 })],
  [at("return"), key({ aurora: 1, tide: 1.4 })],
  [routeLength, key({})],
];

const vec = () => ({ value: new THREE.Vector3() }), num = (value = 0) => ({ value });
export const air = {
  clock: num(), moonDir: { value: moonDirection }, eye: vec(),
  zenith: vec(), horizon: vec(), glow: vec(), keyLight: vec(), fill: vec(),
  aurora: num(), auroraLow: vec(), auroraHigh: vec(),
  stars: num(), cosmic: num(), fogDensity: num(), cover: num(), tide: num(), plate: num(), dusk: num(),
  blueHour: num(), festival: { value: new THREE.Vector4() }, festivalHue: vec(),
  flash: num(), noiseMap: { value: null as THREE.Texture | null }, probe: { value: null as THREE.Texture | null },
};
const smooth = (t: number) => t * t * (3 - 2 * t);
export function updateAir(s: number, sky: "aurora" | "moon" | "dusk") {
  let i = 0;
  while (i < table.length - 2 && table[i + 1][0] <= s) i++;
  const [s0, a] = table[i], [s1, b] = table[i + 1], t = smooth(THREE.MathUtils.clamp((s - s0) / (s1 - s0), 0, 1));
  const v = (u: { value: THREE.Vector3 }, k: "zenith" | "horizon" | "glow" | "key" | "fill" | "low" | "high") =>
    u.value.set(a[k][0] + (b[k][0] - a[k][0]) * t, a[k][1] + (b[k][1] - a[k][1]) * t, a[k][2] + (b[k][2] - a[k][2]) * t);
  const n = (u: { value: number }, k: "aurora" | "stars" | "cosmic" | "fog" | "cover" | "tide" | "plate" | "dusk") => { u.value = a[k] + (b[k] - a[k]) * t; };
  v(air.zenith, "zenith"); v(air.horizon, "horizon"); v(air.glow, "glow"); v(air.keyLight, "key"); v(air.fill, "fill");
  v(air.auroraLow, "low"); v(air.auroraHigh, "high");
  n(air.aurora, "aurora"); n(air.stars, "stars"); n(air.cosmic, "cosmic"); n(air.fogDensity, "fog"); n(air.cover, "cover"); n(air.tide, "tide"); n(air.plate, "plate"); n(air.dusk, "dusk");
  // The sky chosen in the lounge carries over: calmer lights for Moonlight, a warmer rim for Dusk.
  if (sky === "moon") { air.aurora.value *= .35; air.keyLight.value.multiplyScalar(1.15); }
  if (sky === "dusk") { air.aurora.value *= .6; air.glow.value.x *= 1.7; air.glow.value.y *= 1.35; air.dusk.value = Math.max(air.dusk.value, .8); }
}

export const airUniforms = {
  blueHour: air.blueHour, festival: air.festival, festivalHue: air.festivalHue,
  clock: air.clock, moonDir: air.moonDir, eye: air.eye, zenith: air.zenith, horizon: air.horizon, glow: air.glow, keyLight: air.keyLight, fill: air.fill,
  aurora: air.aurora, auroraLow: air.auroraLow, auroraHigh: air.auroraHigh, stars: air.stars, cosmic: air.cosmic, fogDensity: air.fogDensity,
  cover: air.cover, tide: air.tide, plate: air.plate, dusk: air.dusk, noiseMap: air.noiseMap,
};

export const airGlsl = `
uniform float blueHour; uniform vec4 festival; uniform vec3 festivalHue;
uniform float clock, aurora, stars, cosmic, fogDensity, cover, tide, plate, dusk;
uniform vec3 moonDir, eye, zenith, horizon, glow, keyLight, fill, auroraLow, auroraHigh;
uniform sampler2D noiseMap;
// The clear air without its lights: what distance fades into.
vec3 airColor(vec3 d){
  float h = max(d.y, 0.);
  float c = dot(normalize(d.xz + 1e-5), normalize(moonDir.xz));
  vec3 col = mix(horizon, zenith, 1. - exp(-h * 3.4));
  col += glow * exp(-h * 13.) * (.30 + .70 * pow(max(0., .5 - .5 * c), 1.4));
  float m = max(0., dot(d, moonDir));
  col += keyLight * (.035 * pow(m, 5.) + .10 * pow(m, 42.));
  return col * mix(1., .52, smoothstep(0., -.35, d.y));
}
float airDepth(float dist, float y0, float y1){
  // Exponential in height (scale 260 m), integrated along the ray.
  float k = (y1 - y0) / 260.;
  float avg = exp(-max(y0, 0.) / 260.) * (abs(k) > 1e-3 ? (1. - exp(-k)) / k : 1.);
  return 1. - exp(-dist * fogDensity * (.22 + 1.5 * clamp(avg, 0., 4.)));
}
vec3 throughAir(vec3 col, vec3 world){
  vec3 v = world - eye; float dist = length(v);
  float a = airDepth(dist, eye.y, world.y);
  vec3 d = v / dist; d.y = max(d.y, .015);
  return mix(col, airColor(normalize(d)), a);
}
vec3 skyLight(vec3 n){
  return fill * (.62 + .38 * n.y) + (auroraLow * .030 + auroraHigh * .012) * aurora * (.5 + .5 * n.y);
}
`;

/** Curtains of light marched through their own height, so every ray and fold stands in depth. */
export const auroraGlsl = `
float curtain(vec2 p){
  vec2 w = textureLod(noiseMap, p * .115 + vec2(clock * .0011, -clock * .0007), 0.).rg - .5;
  vec2 q = p + w * 2.6;
  float a = textureLod(noiseMap, q * vec2(.060, .128) + vec2(-clock * .0009, clock * .0013), 0.).r;
  float line = 1. - abs(a * 2. - 1.) * 2.7;
  line = max(line, 0.); line *= line; line *= line;
  float ray = textureLod(noiseMap, q * vec2(1.18, .47) + vec2(clock * .010, 0.), 0.).b;
  float patchy = textureLod(noiseMap, p * .031 + vec2(.37, clock * .0012), 0.).g;
  return line * (.34 + 1.5 * ray * ray) * smoothstep(.34, .66, patchy);
}
vec3 auroraAt(vec3 d, int steps, float jitter){
  if (d.y < .015 || aurora < .01) return vec3(0.);
  vec3 sum = vec3(0.);
  float inv = 1. / float(steps);
  vec2 base = d.xz / (d.y + .16);
  for (int i = 0; i < steps; i++){
    float f = (float(i) + jitter) * inv;
    vec2 p = base * (1. + f * .62) * 2.1 + eye.xz * .00022;
    float c = curtain(p);
    vec3 tint = mix(auroraLow, auroraHigh, smoothstep(.06, .72, f));
    sum += c * tint * exp(-f * 2.7) * smoothstep(0., .07, f);
  }
  return sum * inv * 3.0 * aurora * smoothstep(.015, .17, d.y);
}
`;

/** The night over the lounge window: the same photographed coast and the same folded ribbon of light as
 * ocean.ts draws there, so stepping aboard never changes the sky. */
export const loungeSkyGlsl = `
vec3 nightPlate(sampler2D pano, vec3 d, float lod){
  float a = atan(d.x, -d.z), latitude = asin(clamp(d.y, -1., 1.));
  float u = fract(.5 + a * .31830988618 + .068 * sin(2. * a) + .026 * sin(a)), v = .068 + max(latitude, -.004) * 1.11;
  vec2 uv = vec2(.05 + .90 * u, v);
  vec3 c = textureLod(pano, uv, lod).rgb;
  float edge = min(u, 1. - u) * .90;
  if (edge < .05) c = mix(c, textureLod(pano, uv + vec2(u < .5 ? .90 : -.90, 0.), lod).rgb, .5 * (1. - smoothstep(0., .05, edge)));
  float h = exp(-4.4 * max(latitude, 0.));
  vec3 col = c * mix(vec3(.65, .77, .94), vec3(1.34, .92, .78), dusk) + (vec3(.66, .155, .052) * h * h + vec3(.065, .018, .09) * h) * dusk * smoothstep(.005, .062, c.b);
  return mix(col, vec3(.002, .005, .017), smoothstep(.78, 1., uv.y));
}
vec3 ribbon(vec3 d, float t){
  float a = atan(d.x, -d.z);
  float mask = smoothstep(.08, .31, d.y) * (1. - smoothstep(1.08, 1.66, abs(a)));
  if (mask < .002) return vec3(0.);
  float fold = a + .115 * sin(6. * a + .065 * t) + .032 * sin(15. * a - .052 * t);
  float beam = fold - d.y * (.18 + .22 * a);
  vec3 threads = textureLod(noiseMap, vec2(beam * .88 - .006 * t, .34 + .002 * t), 0.).rgb;
  float hem = .34 + .105 * sin(3.7 * fold + .24) + .055 * sin(8. * fold + .046 * t) + .05 * (threads.b - .5);
  float h = d.y - hem, core = smoothstep(-.035, .02, h) * exp(-max(h, 0.) * 11.), veil = smoothstep(-.12, .06, h) * exp(-max(h, 0.) * 5.);
  float energy = (.24 + 1.34 * threads.b * threads.b + .23 * threads.g) * (.65 + .35 * sin(7. * fold + .18 * t));
  vec3 tint = mix(vec3(.014, .54, .34), vec3(.19, .05, .48), smoothstep(-.02, .17, h));
  float fibres = textureLod(noiseMap, vec2(beam * 2.35 + .014 * t, .73 + .002 * t), 0.).g;
  return mask * energy * (tint * core * (.43 + 2.35 * fibres * fibres) + vec3(.041, .094, .25) * veil);
}
`;
