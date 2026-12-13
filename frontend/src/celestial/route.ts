// A cue sets camera azimuth and elevation in degrees, dolly range, leading
// distance, and bank. The director interpolates the entire rail, including
// each chapter boundary. The -X axis is the animal's direction of travel.
const shots = {
  flank: [19, -11, 1, 0, 0],
  wake: [80, 14, 1.22, 2.7, -3],
  gate: [91, 7, 1.49, 3, 0],
  sweep: [48, 22, 1.76, 2, 5],
  eye: [-28, -4, 0.75, 1.75, -3],
  dive: [54, -34, 1.2, 1, 6],
  far: [36, 17, 2.72, 3.2, 0],
  overhead: [66, 63, 2.03, 1.2, -8],
  glint: [-50, 17, 0.86, 1, 4],
  rise: [9, -31, 1.85, 1.4, -4],
  chase: [105, 13, 1.13, 2, -5],
  opposite: [151, -6, 1.22, 1.1, 3],
  reverse: [-68, -5, 1.27, 0, 2],
  moon: [-10, -17, 2.27, 2, 0],
  fin: [30, 7, 0.86, 0.65, 2],
  bank: [123, 30, 1.9, 2, 8],
  drift: [2, 12, 1.34, 1, 0],
  summit: [26, 43, 2.5, 2, -5],
  descent: [112, -21, 1.61, 2.4, 5],
  farewell: [74, 4, 3.24, 5, 0],
} as const;
type Shot = keyof typeof shots;
export type Land =
  | "pagoda"
  | "sunTemple"
  | "glacier"
  | "observatory"
  | "aqueduct"
  | "schooner"
  | "crescent"
  | "harp"
  | "helix"
  | "orrery"
  | "sunwheel"
  | "amphitheatre"
  | "lanterns"
  | "clock"
  | "shell"
  | "grove"
  | "cascade"
  | "lotus"
  | "spire"
  | "berg"
  | "coral"
  | "arch"
  | "crystal"
  | "lava"
  | "garden"
  | "ruin"
  | "moon";
export type Shoal = "clown" | "tang" | "idol" | "anthias";
export type Visitor = "turtle" | "dolphin" | "puffer" | "octopus";
export type Marine = Shoal | Visitor;
export type Species = "manta" | "koi" | "tern" | "jelly" | "dragon" | Marine;
type Leg = {
  ko: string;
  en: string;
  sky: number;
  haze: number;
  glint: number;
  foreground: Land[];
  lands: Land[];
  fauna: Species[];
  rail: Shot[];
  gates: number[];
};
const scenes: Leg[] = [
  {
    ko: "별빛 항구",
    en: "Starfall Harbor",
    sky: 0,
    haze: 0x3269ac,
    glint: 0xffc477,
    foreground: ["crescent", "lanterns", "schooner", "clock"],
    lands: ["spire", "schooner", "clock", "aqueduct", "orrery", "harp", "cascade", "arch", "crescent", "lanterns"],
    fauna: ["manta", "koi", "tern", "manta", "dragon"],
    rail: ["flank", "wake", "sweep", "eye", "drift", "gate", "opposite", "bank", "summit", "fin"],
    gates: [9, 28, 50, 84],
  },
  {
    ko: "오로라 해협",
    en: "Aurora Strait",
    sky: 1,
    haze: 0x246b81,
    glint: 0x67ffea,
    foreground: ["moon", "berg", "helix", "crystal"],
    lands: ["glacier", "crescent", "crystal", "moon", "orrery", "cascade", "clock", "helix", "aqueduct", "schooner"],
    fauna: ["tern", "manta", "jelly", "koi", "tern"],
    rail: ["drift", "fin", "overhead", "gate", "dive", "flank", "reverse", "moon", "sweep", "chase"],
    gates: [16, 31, 36, 69, 92],
  },
  {
    ko: "산호의 심해",
    en: "Coral Abyss",
    sky: 4,
    haze: 0x11497d,
    glint: 0x4adfff,
    foreground: ["lotus", "shell", "coral", "ruin"],
    lands: ["coral", "shell", "helix", "ruin", "cascade", "lotus", "schooner", "moon", "harp", "grove"],
    fauna: ["koi", "jelly", "manta", "jelly", "dragon"],
    rail: ["sweep", "opposite", "gate", "overhead", "fin", "eye", "rise", "dive", "wake", "far"],
    gates: [22, 57, 80],
  },
  {
    ko: "벚꽃 공중정원",
    en: "Suspended Gardens",
    sky: 5,
    haze: 0xb988ad,
    glint: 0xffb3df,
    foreground: ["lanterns", "lotus", "garden", "crescent"],
    lands: ["pagoda", "lanterns", "garden", "grove", "harp", "cascade", "aqueduct", "lotus", "arch", "shell"],
    fauna: ["tern", "koi", "tern", "dragon", "manta"],
    rail: ["flank", "glint", "summit", "wake", "chase", "bank", "far", "drift", "rise", "eye"],
    gates: [29, 40, 66, 89],
  },
  {
    ko: "황혼의 사원",
    en: "Temples at Dusk",
    sky: 2,
    haze: 0xb25865,
    glint: 0xffb24b,
    foreground: ["sunwheel", "lanterns", "clock", "harp"],
    lands: [
      "sunTemple",
      "sunwheel",
      "clock",
      "amphitheatre",
      "lava",
      "aqueduct",
      "harp",
      "spire",
      "lanterns",
      "orrery",
    ],
    fauna: ["dragon", "tern", "koi", "dragon", "tern"],
    rail: ["reverse", "moon", "dive", "gate", "opposite", "chase", "fin", "summit", "wake", "gate"],
    gates: [14, 30, 64, 81, 93],
  },
  {
    ko: "불의 협곡",
    en: "Rift of Embers",
    sky: 6,
    haze: 0x802942,
    glint: 0xff6126,
    foreground: ["lava", "sunwheel", "helix", "ruin"],
    lands: ["lava", "sunTemple", "ruin", "sunwheel", "cascade", "clock", "amphitheatre", "lanterns", "spire", "arch"],
    fauna: ["dragon", "koi", "dragon", "tern", "manta"],
    rail: ["sweep", "descent", "wake", "fin", "far", "overhead", "chase", "gate", "dive", "flank"],
    gates: [19, 21, 48, 69, 72, 75],
  },
  {
    ko: "수정의 고리",
    en: "Crystal Orbit",
    sky: 3,
    haze: 0x623581,
    glint: 0xff77ed,
    foreground: ["crystal", "moon", "helix", "crescent"],
    lands: ["crystal", "helix", "observatory", "harp", "shell", "crescent", "arch", "orrery", "lanterns", "clock"],
    fauna: ["jelly", "manta", "koi", "jelly", "manta"],
    rail: ["opposite", "rise", "moon", "sweep", "gate", "bank", "opposite", "descent", "overhead", "drift"],
    gates: [8, 35, 41, 47, 78],
  },
  {
    ko: "얼어붙은 궁전",
    en: "Glacial Court",
    sky: 7,
    haze: 0x4664ab,
    glint: 0xa1cfff,
    foreground: ["berg", "crystal", "crescent", "moon"],
    lands: ["glacier", "arch", "schooner", "spire", "moon", "clock", "aqueduct", "crystal", "orrery", "harp"],
    fauna: ["manta", "dragon", "tern", "jelly", "tern"],
    rail: ["far", "wake", "fin", "glint", "flank", "summit", "gate", "descent", "chase", "opposite"],
    gates: [10, 26, 60, 79, 83],
  },
  {
    ko: "잠든 고대 도시",
    en: "Sunken Metropolis",
    sky: 8,
    haze: 0x0d5a65,
    glint: 0x58ffbe,
    foreground: ["shell", "arch", "helix", "coral"],
    lands: ["amphitheatre", "aqueduct", "coral", "arch", "shell", "helix", "clock", "ruin", "cascade", "lotus"],
    fauna: ["jelly", "koi", "dragon", "manta", "koi"],
    rail: ["drift", "gate", "dive", "rise", "reverse", "eye", "overhead", "sweep", "chase", "wake"],
    gates: [11, 43, 68, 90],
  },
  {
    ko: "여명의 계단",
    en: "Steps of the Sun",
    sky: 9,
    haze: 0xad5150,
    glint: 0xffdc83,
    foreground: ["schooner", "lanterns", "sunwheel", "orrery"],
    lands: ["sunTemple", "schooner", "aqueduct", "cascade", "spire", "clock", "garden", "harp", "orrery", "arch"],
    fauna: ["tern", "dragon", "manta", "tern", "koi"],
    rail: ["far", "rise", "fin", "wake", "far", "chase", "opposite", "gate", "farewell", "far"],
    gates: [7, 30, 55, 70, 74, 78],
  },
  {
    ko: "월식의 궤도",
    en: "Eclipse Passage",
    sky: 10,
    haze: 0x42316a,
    glint: 0xafa0ff,
    foreground: ["orrery", "moon", "helix", "crescent"],
    lands: [
      "observatory",
      "orrery",
      "crescent",
      "helix",
      "amphitheatre",
      "crystal",
      "sunwheel",
      "harp",
      "arch",
      "shell",
    ],
    fauna: ["manta", "jelly", "dragon", "jelly", "dragon"],
    rail: ["rise", "reverse", "moon", "drift", "fin", "bank", "gate", "overhead", "descent", "chase"],
    gates: [18, 39, 58, 62, 93],
  },
  {
    ko: "꽃비의 호수",
    en: "Lake of Blossoms",
    sky: 11,
    haze: 0x895c9f,
    glint: 0xffdfa0,
    foreground: ["lotus", "garden", "lanterns", "shell"],
    lands: [
      "pagoda",
      "schooner",
      "garden",
      "cascade",
      "sunwheel",
      "lotus",
      "lanterns",
      "amphitheatre",
      "harp",
      "crescent",
    ],
    fauna: ["koi", "manta", "dragon", "tern", "manta"],
    rail: ["moon", "wake", "drift", "eye", "sweep", "gate", "fin", "bank", "chase", "far"],
    gates: [12, 32, 51, 55, 59, 80, 94],
  },
];
export const themes = [
  { ko: "천공 왕국", en: "Sky Kingdom" },
  { ko: "비취 심해", en: "Jade Abyss" },
  { ko: "꽃의 낙원", en: "Blossom Paradise" },
  { ko: "태양의 제국", en: "Solar Empire" },
  { ko: "극광의 수정계", en: "Aurora Crystals" },
  { ko: "별의 귀환", en: "Stellar Return" },
];
export const chapters = [0, 7, 2, 8, 3, 11, 4, 5, 1, 6, 10, 9].map((i) => scenes[i]);
export const duration = 1200;
export const speed = 5.2;
export const wrap = (n: number, period = duration) => n - Math.floor(n / period) * period;
export const leg = (at: number) => chapters[Math.floor(wrap(at) / 100)];
export const routeY = (x: number) =>
  2.5 * Math.sin((x * 43 * Math.PI * 2) / 6240) + 1.65 * Math.sin((x * 75 * Math.PI * 2) / 6240 + 0.8);
export const routeZ = (x: number) =>
  3.7 * Math.sin((x * 38 * Math.PI * 2) / 6240) + 1.26 * Math.sin((x * 96 * Math.PI * 2) / 6240);

// Periodic path frequencies keep the world continuous across the final seam.
// Use the nearest point on a 6240-unit circuit rather than ever-growing coordinates.
const keys = chapters.flatMap((c) => c.rail.map((name) => shots[name]));
export function rail(at: number, out: Float32Array) {
  const step = Math.floor(at / 10),
    u = at / 10 - step;
  const a = keys[wrap(step - 1, keys.length)],
    b = keys[step],
    c = keys[(step + 1) % keys.length],
    d = keys[(step + 2) % keys.length];
  for (let i = 0; i < 5; i++)
    out[i] =
      b[i] +
      0.5 * u * (c[i] - a[i] + u * (2 * a[i] - 5 * b[i] + 4 * c[i] - d[i] + u * (3 * (b[i] - c[i]) + d[i] - a[i])));
}
