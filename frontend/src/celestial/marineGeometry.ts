import type { Marine } from "./route";
const { cos, sin, PI, pow } = Math;
type P = [number, number, number];
type Skin = (rows: number, sides: number, material: number, surface: (u: number, a: number) => P) => void;
type Oval = (center: P, radii: P, material: number, detail?: number) => void;

// The common pattern attribute stores a material slot, length along the
// surface and a unit circle. This lets all fins use the same deformation.
export function marineGeometry(
  type: Marine,
  skin: Skin,
  oval: Oval,
  eye: (x: number, y: number, z: number, r: number) => void,
) {
  const sides = [-1, 1];
  function gaze(x: number, y: number, z: number, r: number) {
    for (const s of sides) {
      eye(x, y, z * s, r);
      oval([x - 0.41 * r, y + 0.32 * r, s * (z + 0.79 * r)], [0.223 * r, 0.213 * r, 0.175 * r], 1, 4);
    }
  }
  if (type === "turtle") {
    // A low plastron under a domed, slightly scalloped carapace.
    skin(26, 72, 4, (u, a) => {
      const r = sin(u * PI * 0.5),
        scallop = 1 + 0.016 * cos(24 * a) * pow(u, 6);
      return [
        1.21 * r * cos(a) * scallop,
        0.023 + 0.57 * cos(u * PI * 0.5) - 0.093 * r * cos(a),
        0.89 * r * sin(a) * scallop * (1 - 0.17 * r * cos(a)),
      ];
    });
    oval([0, -0.029, 0], [1.19, 0.254, 0.865], 5, 18);
    skin(72, 8, 6, (u, b) => {
      const a = 2 * PI * u,
        r = 1 + 0.016 * cos(24 * a) + 0.038 * cos(b);
      return [1.21 * r * cos(a), 0.023 - 0.093 * cos(a) + 0.049 * sin(b), 0.89 * r * sin(a) * (1 - 0.17 * cos(a))];
    });
    oval([-1.07, 0.063, 0], [0.51, 0.238, 0.288], 0, 12);
    oval([-1.484, 0.175, 0], [0.393, 0.299, 0.333], 0, 15);
    oval([-1.69, 0.084, 0], [0.233, 0.159, 0.264], 5, 10);
    oval([-1.847, 0.066, 0], [0.092, 0.022, 0.194], 3, 7);
    gaze(-1.633, 0.232, 0.289, 0.074);
    for (const s of sides) {
      oval([-1.815, 0.255, 0.114 * s], [0.029, 0.024, 0.026], 3, 5);
      // Front flippers sweep backwards towards a narrow blade. Rear
      // flippers pivot independently and are shorter and more rounded.
      skin(28, 14, 7, (u, a) => {
        const w = 0.32 * pow(sin(PI * u), 0.49) * (1.33 - 0.84 * u);
        return [
          -0.747 - 0.29 * sin(PI * u) + 0.64 * u * u + w * cos(a),
          -0.02 - 0.175 * u + 0.087 * sin(a) * (1 - u * u) + 0.083 * u * cos(a),
          s * (0.417 + 1.54 * u),
        ];
      });
      skin(18, 10, 8, (u, a) => [
        0.55 + 0.83 * u,
        -0.12 - 0.127 * u + 0.089 * sin(a) * sin(PI * u),
        s * (0.43 + 0.43 * u + 0.244 * cos(a) * pow(sin(PI * u), 0.56)),
      ]);
    }
    return;
  }
  if (type === "dolphin") {
    skin(48, 28, 0, (u, a) => {
      const r = pow(sin(PI * u), 0.47) * (1.48 - 1.27 * u) + 0.083 * u;
      return [-1.46 + 3.36 * u, 0.485 * r * sin(a) + 0.076 * sin(PI * u) - 0.08 * u, 0.427 * r * cos(a)];
    });
    oval([-1.51, -0.091, 0], [0.475, 0.135, 0.19], 0, 13);
    oval([-1.535, -0.164, 0], [0.442, 0.081, 0.164], 1, 10);
    gaze(-1.132, 0.036, 0.334, 0.049);
    for (const s of sides) {
      skin(16, 6, 3, (u, a) => [
        -1.982 + 0.731 * u,
        -0.141 + 0.06 * pow(u, 3) + 0.011 * cos(a),
        s * (0.164 * pow(sin(PI * u), 0.5) + 0.167 * pow(u, 3) + 0.009 * sin(a)),
      ]);
      skin(19, 10, 4, (u, a) => [
        -0.67 + 0.76 * u + 0.194 * (1 - u) * cos(a),
        -0.157 - 0.52 * u + 0.053 * sin(a) * (1 - u),
        s * (0.251 + 0.6 * u),
      ]);
      skin(22, 12, 4, (u, a) => [
        1.869 + 0.45 * u * u + 0.32 * (1 - u * u) * cos(a),
        -0.066 + 0.079 * sin(a) * (1 - u) + 0.065 * u * u,
        s * (0.814 * u),
      ]);
    }
    skin(22, 12, 4, (u, a) => [
      0.04 + 0.53 * u * u + 0.392 * pow(1 - u, 1.49) * cos(a),
      0.267 + 0.655 * u,
      0.092 * sin(a) * (1 - u),
    ]);
    return;
  }
  if (type === "octopus") {
    oval([0.162, 0.443, 0], [0.63, 0.778, 0.6], 0, 17);
    oval([-0.106, -0.056, 0], [0.578, 0.448, 0.581], 0, 14);
    for (const s of sides) {
      oval([-0.427, 0.082, 0.362 * s], [0.243, 0.244, 0.211], 0, 10);
      oval([-0.56, 0.081, 0.467 * s], [0.147, 0.147, 0.117], 2, 9);
      oval([-0.613, 0.081, 0.539 * s], [0.116, 0.045, 0.043], 3, 8);
      oval([-0.631, 0.119, 0.569 * s], [0.029, 0.029, 0.026], 1, 5);
    }
    for (let j = 0; j < 8; j++) {
      const angle = (j * PI) / 4 + 0.16;
      skin(36, 12, 4, (u, a) => {
        const theta = angle + 0.34 * sin(4.9 * u + angle) * u;
        const r = 0.246 + u * (1.18 + 0.181 * sin(3 * angle)) + 0.161 * sin(6.7 * u);
        const w = 0.217 * pow(1 - u, 0.817);
        const curl = 0.4 * cos(6.1 * u + angle) * u;
        return [
          r * cos(theta) - w * sin(theta) * cos(a),
          -0.21 - 0.77 * u + 0.32 * pow(u, 4) + curl + w * sin(a),
          r * sin(theta) + w * cos(theta) * cos(a),
        ];
      });
    }
    return;
  }
  // Reef fish use different body depths, peduncles and fin outlines.
  const idol = type === "idol",
    puffer = type === "puffer",
    tang = type === "tang",
    anthias = type === "anthias";
  const height = idol ? 0.71 : puffer ? 0.697 : tang ? 0.523 : anthias ? 0.264 : 0.384;
  const width = puffer ? 0.66 : anthias ? 0.158 : 0.218;
  const profile = (u: number) => pow(Math.max(0, sin(PI * u)), puffer ? 0.49 : 0.69) * (1.27 - 0.62 * u) + u * 0.113;
  skin(30, 24, 0, (u, a) => {
    const r = profile(u);
    return [-0.93 + 1.762 * u, height * r * sin(a) + (idol ? -0.182 * pow(1 - u, 5) : 0), width * r * cos(a)];
  });
  const mouth = idol ? -0.183 : -0.034;
  oval([-0.919, mouth, 0], [idol ? 0.124 : 0.061, 0.049, 0.07], 0, 6);
  const ex = puffer ? 0.19 : 0.16;
  gaze(-0.93 + 1.762 * ex, height * 0.227, width * profile(ex) * 0.914, puffer ? 0.122 : 0.079);
  // A broad rounded caudal fan, a tapered crescent or a forked lyre tail.
  skin(18, 18, 4, (u, a) => {
    const fork = anthias ? 0.474 : tang ? 0.185 : idol ? 0.137 : 0;
    const flare = anthias ? 0.392 : puffer ? 0.232 : 0.342;
    const edge = cos(a);
    return [
      0.714 + (0.536 + fork * edge * edge) * u - (fork ? 0 : 0.176) * u * edge * edge,
      (0.067 + flare * pow(u, 0.89)) * edge,
      0.047 * (1 - 0.89 * u) * sin(a),
    ];
  });
  for (const s of sides) {
    skin(12, 8, 5, (u, a) => [
      -0.346 + 0.426 * u,
      -0.06 - 0.115 * u + 0.171 * cos(a) * sin(PI * u),
      s * (width * 0.76 + 0.356 * u + 0.026 * sin(a)),
    ]);
    if (!puffer) {
      skin(23, 10, 6, (u, a) => {
        const x = 0.296 + 0.61 * u;
        const peak = idol ? 1.08 : tang ? 0.31 : anthias ? 0.35 : 0.227;
        const fin = peak * pow(sin(PI * u), 0.67) * pow(1 - u, idol ? 1.72 : 0.46);
        return [
          -0.93 + 1.762 * x + 0.19 * fin,
          s * (height * profile(x) * 0.914 + fin * (0.61 + 0.52 * cos(a))),
          0.036 * sin(a) * sin(PI * u),
        ];
      });
    }
  }
  if (idol)
    skin(28, 8, 7, (u, a) => [
      -0.066 + 1.81 * u,
      0.67 + 0.531 * sin(2.61 * u) + 0.135 * sin(6 * u) + 0.12 * (1 - u) * cos(a),
      0.026 * (1 - u) * sin(a),
    ]);
  if (puffer) {
    // Short tapered spines follow the curved back and flanks.
    for (let i = 0; i < 7; i++)
      for (let j = 0; j < 12; j++) {
        const a = ((j + (i % 2) * 0.5) * PI) / 6,
          x = 0.264 + i * 0.091,
          r = profile(x);
        skin(3, 5, 6, (u, b) => [
          -0.93 + 1.762 * x + 0.073 * u + 0.04 * (1 - u) * cos(b),
          (height * r - 0.03 + 0.14 * u) * sin(a) + 0.043 * (1 - u) * sin(b) * cos(a),
          (width * r - 0.03 + 0.14 * u) * cos(a) - 0.043 * (1 - u) * sin(b) * sin(a),
        ]);
      }
  }
}
