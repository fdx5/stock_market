import * as T from "three";
import type { Species } from "./route";
import { marineGeometry } from "./marineGeometry";

const { sin, cos, pow, PI } = Math;
type P = [number, number, number];

// Closed cross sections. Keep the longitudinal and angular coordinates on
// each part so patterns follow the surface through every bend and bank.
export function animal(species: Species) {
  const vertices: number[] = [],
    indices: number[] = [],
    styles: number[] = [];
  function skin(n: number, m: number, style: number, at: (u: number, a: number) => P) {
    const start = vertices.length / 3;
    for (let i = 0; i <= n; i++) {
      for (let j = 0; j < m; j++) {
        const angle = (2 * PI * j) / m;
        vertices.push(...at(i / n, angle));
        styles.push(style, i / n, cos(angle), sin(angle));
        const a = start + i * m + j,
          b = start + i * m + ((j + 1) % m);
        if (i < n) indices.push(a, b, a + m, b, b + m, a + m);
      }
    }
  }
  function oval(center: P, r: P, style: number, detail = 8) {
    skin(detail, detail * 2, style, (u, a) => [
      center[0] - r[0] * cos(u * PI),
      center[1] + r[1] * sin(u * PI) * cos(a),
      center[2] + r[2] * sin(u * PI) * sin(a),
    ]);
  }
  function eye(x: number, y: number, z: number, r: number) {
    oval([x, y, z], [r * 1.22, r, r * 0.72], 2, 6);
    oval([x - 0.12 * r, y, z + Math.sign(z) * r * 0.38], [r * 0.78, r * 0.81, r * 0.52], 3, 6);
  }
  // 0 body, 1 pearl, 2 gilt, 3 obsidian, 4+ species-specific membranes.
  if (species === "manta") {
    skin(36, 32, 0, (u, a) => {
      const r = pow(sin(PI * u), 0.41) * (1.59 - 1.34 * u);
      return [-1.02 + 2 * u, 0.225 * r * sin(a), 0.56 * r * cos(a)];
    });
    for (const s of [-1, 1]) {
      skin(42, 20, 4, (u, a) => {
        const chord = 0.92 * pow(1 - u, 0.68);
        return [
          -0.11 + 0.28 * u + 0.61 * u * u + chord * cos(a),
          0.17 * pow(1 - u, 1.3) * sin(a) - 0.07 * cos(a) * sin(PI * u),
          s * (0.12 + 2.3 * u),
        ];
      });
      // Rolled cephalic lobes and five pairs of ventral gill slits.
      skin(18, 10, 1, (u, a) => [
        -0.64 - 0.72 * u,
        0.11 * u * u + (0.13 - 0.09 * u) * cos(a),
        s * (0.37 - 0.14 * u + 0.09 * sin(a) * (1 - u) + 0.08 * sin(PI * u)),
      ]);
      eye(-0.77, 0.054, 0.503 * s, 0.088);
      for (let j = 0; j < 5; j++) {
        skin(8, 4, 3, (u, a) => [
          -0.66 + j * 0.112 + 0.065 * sin(PI * u) + 0.015 * cos(a),
          -0.236 + 0.08 * u * u + 0.016 * sin(a),
          s * (0.09 + 0.32 * u),
        ]);
      }
    }
    skin(32, 8, 2, (u, a) => [0.68 + 2.46 * u, 0.065 * (1 - u) * cos(a) + 0.1 * u, 0.068 * (1 - u) * sin(a)]);
    skin(9, 8, 0, (u, a) => [0.54 + 0.31 * u + 0.19 * (1 - u) * cos(a), 0.07 + 0.32 * u, 0.05 * (1 - u) * sin(a)]);
  } else if (species === "koi") {
    skin(30, 20, 0, (u, a) => {
      const r = pow(sin(PI * u), 0.58) * (1.44 - 1.01 * u) + 0.075 * u;
      return [-1.03 + 1.92 * u, 0.36 * r * sin(a) + 0.055 * sin(u * PI), 0.293 * r * cos(a)];
    });
    oval([-1.018, -0.028, 0], [0.058, 0.057, 0.113], 2, 5);
    skin(12, 6, 4, (u, a) => [
      -0.34 + 1.02 * u,
      0.31 - 0.21 * u + (0.29 + 0.092 * cos(a)) * sin(PI * u),
      0.035 * sin(a),
    ]);
    for (const s of [-1, 1]) {
      eye(-0.773, 0.086, 0.225 * s, 0.061);
      skin(9, 4, 2, (u, a) => [
        -1.01 + 0.43 * u,
        -0.029 - 0.185 * sin(u * 2.5) + 0.012 * cos(a),
        s * (0.08 + 0.22 * u + 0.012 * sin(a)),
      ]);
      for (let i = 0; i < 2; i++) {
        skin(12, 8, 4, (u, a) => [
          -0.41 + 0.65 * i + 0.64 * u + 0.21 * sin(PI * u) * cos(a),
          -0.08 - 0.17 * u - 0.12 * i + 0.027 * sin(a),
          s * (0.22 + 0.39 * u - 0.096 * i),
        ]);
      }
      skin(18, 10, 4, (u, a) => [
        0.76 + 0.91 * u + 0.205 * sin(PI * u) * cos(a),
        s * (0.04 + 0.51 * u * u + 0.18 * sin(PI * u) * cos(a)),
        0.055 * (1 - u) * sin(a),
      ]);
    }
  } else if (species === "tern") {
    skin(28, 18, 1, (u, a) => {
      const r = pow(sin(PI * u), 0.58) * (1.48 - 1.03 * u);
      return [-0.98 + 1.91 * u, 0.231 * r * sin(a), 0.22 * r * cos(a)];
    });
    oval([-0.867, 0.144, 0], [0.274, 0.221, 0.196], 0, 11);
    skin(9, 10, 2, (u, a) => [
      -1.04 - 0.49 * u,
      0.117 + 0.076 * (1 - u) * cos(a) - 0.04 * u * u,
      0.084 * (1 - u) * sin(a),
    ]);
    for (const s of [-1, 1]) {
      eye(-0.96, 0.191, 0.175 * s, 0.042);
      skin(26, 12, 1, (u, a) => [
        -0.14 - 0.19 * sin(PI * u) + 0.58 * u * u + 0.496 * pow(1 - u, 0.55) * cos(a),
        0.084 * (1 - u) * sin(a) + 0.13 * sin(PI * u),
        s * (0.08 + 1.95 * u),
      ]);
      // Overlapping primary and secondary flight feathers and forked tail.
      for (let i = 0; i < 14; i++) {
        const k = i / 13;
        skin(8, 6, i > 9 ? 3 : 4, (u, a) => [
          -0.19 + 0.33 * k * k + (0.64 - 0.17 * k) * u + 0.083 * sin(PI * u) * cos(a),
          0.112 * sin(PI * k) - 0.09 * u * u + 0.014 * sin(a),
          s * (0.29 + 1.35 * k + (0.064 + 0.49 * k * k) * u - 0.12 * sin(PI * u) * cos(a)),
        ]);
      }
      skin(14, 8, 1, (u, a) => [
        0.51 + 1.04 * u,
        0.026 * sin(a) + 0.05 * u * u,
        s * (0.059 + 0.28 * u * u + 0.125 * sin(PI * u) * cos(a)),
      ]);
    }
  } else if (species === "jelly") {
    skin(28, 72, 0, (u, a) => {
      const r = sin(2.09 * u) * (0.89 + 0.038 * cos(12 * a) * u);
      return [r * cos(a), 0.19 + 0.83 * cos(2.09 * u) + 0.074 * cos(12 * a) * u * u, r * sin(a)];
    });
    oval([0, 0.24, 0], [0.47, 0.4, 0.47], 2, 14);
    for (let j = 0; j < 24; j++) {
      const b = (j * PI) / 12;
      const arm = j % 4 === 0;
      skin(32, arm ? 8 : 5, arm ? 4 : 1, (u, a) => {
        const phase = 9 * u + b,
          r = arm ? 0.27 + 0.15 * sin(phase) : 0.72 + 0.075 * cos(phase);
        const width = (arm ? 0.094 + 0.036 * sin(41 * u) : 0.017) * (1 - u * u);
        return [
          r * cos(b + u * 0.7) + width * cos(a),
          0.19 - (arm ? 2.35 : 2.18 + 0.67 * sin(5 * b + 0.8)) * u,
          r * sin(b + u * 0.7) + width * sin(a),
        ];
      });
      oval([0.758 * cos(b), -0.21 + 0.071 * cos(12 * b), 0.758 * sin(b)], [0.05, 0.064, 0.05], 2, 5);
    }
  } else if (species === "dragon") {
    skin(108, 28, 0, (u, a) => {
      const r = 0.398 * pow(1 - u, 0.62) * (1 - 0.16 * cos(13 * u));
      return [-3.8 + 8.54 * u, r * sin(a), r * cos(a)];
    });
    // The upper skull, lower jaw and mouth share the same hinge. Keep
    // cross sections broad over the cheekbones and pinch the nasal bridge.
    function jaw(profile: [number, number, number, number][], material: number) {
      const outline = new T.CatmullRomCurve3(
        profile.map(([x, y, h]) => new T.Vector3(x, y, h)),
        false,
        "catmullrom",
      );
      const breadth = new T.CatmullRomCurve3(
        profile.map(([, , , w], i) => new T.Vector3(i, w, 0)),
        false,
        "catmullrom",
      );
      skin(48, 32, material, (u, a) => {
        const { x, y, z: h } = outline.getPoint(u);
        const w = breadth.getPoint(u).y;
        const arch = (v: number) => Math.sign(v) * pow(Math.abs(v), 0.78);
        return [x, y + Math.max(0.002, h) * arch(sin(a)), Math.max(0.002, w) * arch(cos(a))];
      });
    }
    jaw(
      [
        [-5.46, 0.13, 0.015, 0.04],
        [-5.37, 0.14, 0.143, 0.266],
        [-5.19, 0.158, 0.197, 0.374],
        [-4.94, 0.126, 0.183, 0.396],
        [-4.65, 0.159, 0.213, 0.351],
        [-4.41, 0.185, 0.32, 0.438],
        [-4.14, 0.13, 0.443, 0.561],
        [-3.85, 0.057, 0.525, 0.603],
        [-3.55, 0.025, 0.447, 0.493],
        [-3.24, 0.01, 0.31, 0.307],
        [-3.05, 0, 0.09, 0.07],
      ],
      0,
    );
    jaw(
      [
        [-5.32, -0.398, 0.015, 0.02],
        [-5.19, -0.452, 0.107, 0.24],
        [-4.94, -0.471, 0.123, 0.316],
        [-4.55, -0.43, 0.149, 0.364],
        [-4.19, -0.31, 0.208, 0.47],
        [-3.89, -0.24, 0.225, 0.49],
        [-3.55, -0.21, 0.072, 0.22],
      ],
      5,
    );
    // Sweep tapering horns, tusks and whiskers in a parallel-transport
    // frame so even a curling tip has a round, continuous cross section.
    function sweep(points: P[], radius: number, material: number, steps = 16, around = 8, taper = 0.78) {
      const curve = new T.CatmullRomCurve3(points.map((q) => new T.Vector3(...q)));
      const frames = curve.computeFrenetFrames(steps, false);
      const centers = curve.getSpacedPoints(steps);
      skin(steps, around, material, (u, a) => {
        const i = Math.round(u * steps);
        const width = radius * pow(1 - u, taper);
        const point = centers[i]
          .clone()
          .addScaledVector(frames.normals[i], width * cos(a))
          .addScaledVector(frames.binormals[i], width * sin(a));
        return [point.x, point.y, point.z];
      });
    }
    oval([-4.33, -0.186, 0], [0.425, 0.196, 0.321], 6, 12);
    oval([-4.66, -0.365, 0], [0.43, 0.061, 0.235], 7, 12);
    for (const s of [-1, 1]) {
      const tip = (x: number, y: number, z: number): P => [x, y, s * z];
      // Tilt the orbit towards the bridge. The lids overlap the iris.
      function lens(radius: P, offset: number, style: number) {
        skin(15, 20, style, (u, a) => {
          const x = -radius[0] * cos(u * PI),
            y = radius[1] * sin(u * PI) * cos(a);
          return tip(-4.25 + x, 0.198 + 0.51 * x + y, 0.518 + offset + 0.27 * x + radius[2] * sin(u * PI) * sin(a));
        });
      }
      lens([0.258, 0.137, 0.081], -0.012, 3);
      lens([0.191, 0.089, 0.063], 0.034, 8);
      lens([0.032, 0.081, 0.023], 0.089, 3);
      oval(tip(-4.292, 0.221, 0.596), [0.022, 0.023, 0.012], 1, 5);
      sweep(
        [
          tip(-4.53, 0.197, 0.356),
          tip(-4.3, 0.345, 0.49),
          tip(-3.99, 0.463, 0.589),
          tip(-3.62, 0.617, 0.69),
          tip(-3.34, 0.802, 0.814),
        ],
        0.138,
        9,
        22,
        12,
      );
      sweep(
        [tip(-4.48, 0.112, 0.408), tip(-4.16, 0.084, 0.544), tip(-3.83, 0.211, 0.637), tip(-3.46, 0.424, 0.812)],
        0.07,
        9,
      );
      oval(tip(-5.226, 0.267, 0.242), [0.155, 0.109, 0.115], 9);
      oval(tip(-5.272, 0.303, 0.321), [0.084, 0.056, 0.052], 3);
      // Overlapping plates carry the brow down the cheek and up the snout.
      for (let j = 0; j < 4; j++) {
        const x = -4.34 + 0.136 * j;
        sweep(
          [
            tip(x, 0.04 - 0.053 * j, 0.428 + 0.031 * j),
            tip(x + 0.178, -0.027 - 0.046 * j, 0.548 + 0.013 * j),
            tip(x + 0.496, 0.066 - 0.059 * j, 0.67),
            tip(x + 0.76, 0.185 - 0.08 * j, 0.72),
          ],
          0.093,
          9,
        );
      }
      sweep(
        [
          tip(-5.22, 0.17, 0.196),
          tip(-4.95, 0.26, 0.189),
          tip(-4.63, 0.337, 0.23),
          tip(-4.34, 0.476, 0.29),
          tip(-3.91, 0.59, 0.25),
        ],
        0.086,
        9,
      );
      sweep([tip(-5.18, 0.325, 0.118), tip(-5.05, 0.422, 0.11), tip(-4.929, 0.513, 0.106)], 0.062, 12);
      sweep(
        [tip(-4.35, 0.427, 0.13), tip(-4.013, 0.614, 0.14), tip(-3.65, 0.773, 0.188), tip(-3.49, 0.966, 0.21)],
        0.115,
        9,
      );
      // Stagger the upper fangs and the smaller lower teeth.
      for (let j = 0; j < 8; j++) {
        const x = -5.237 + j * 0.111,
          y = -0.015 - 0.006 * j,
          z = 0.227 + 0.101 * sin(0.39 * j);
        const length = j === 1 ? 0.355 : j === 5 ? 0.227 : 0.124 + 0.041 * cos(j);
        sweep(
          [tip(x, y + 0.041, z), tip(x + 0.014, y - 0.42 * length, z + 0.018), tip(x + 0.072, y - length, z - 0.008)],
          j === 1 ? 0.073 : 0.049,
          10,
          9,
        );
        const lower = -0.391 + 0.012 * j;
        sweep(
          [
            tip(x + 0.067, lower - 0.054, z - 0.041),
            tip(x + 0.086, lower, z - 0.043),
            tip(x + 0.11, lower + (j === 0 ? 0.212 : 0.103), z - 0.047),
          ],
          0.043,
          11,
          8,
        );
      }
      // Branches grow out of the same horn, swept back past the temples.
      sweep(
        [
          tip(-3.96, 0.36, 0.358),
          tip(-3.68, 0.674, 0.432),
          tip(-3.17, 0.94, 0.54),
          tip(-2.82, 1.29, 0.733),
          tip(-2.49, 1.53, 0.826),
        ],
        0.174,
        12,
        30,
        12,
      );
      sweep([tip(-3.47, 0.8, 0.485), tip(-3.427, 1.15, 0.536), tip(-3.215, 1.469, 0.517)], 0.103, 12);
      sweep([tip(-3.086, 1.017, 0.57), tip(-2.686, 1.088, 0.706), tip(-2.317, 1.312, 0.976)], 0.081, 12);
      // A pair of long, recurved barbels with fine trailing filaments.
      for (let k = 0; k < 2; k++) {
        sweep(
          [
            tip(-5.13, 0.022, 0.337),
            tip(-5.56, -0.08, 0.674),
            tip(-5.74, -0.27, 1.05),
            tip(-5.23, -0.578, 1.27),
            tip(-4.33, -0.68 - 0.14 * k, 1.41),
            tip(-3.21, -0.49 - 0.237 * k, 1.72),
            tip(-2.11, -0.165 - 0.39 * k, 1.94),
            tip(-1.49, 0.278 - 0.44 * k, 1.722),
          ],
          k ? 0.013 : 0.038,
          13,
          68,
          8,
          0.57,
        );
      }
      for (let k = 0; k < 20; k++) {
        const x = -5.17 + 0.043 * k,
          z = 0.066 + (0.18 * (k % 4)) / 3 + (0.092 * k) / 20;
        const length = 0.94 + 0.19 * cos(k * 3.89) - 0.012 * k;
        const curl = 0.21 * sin(k * 2.17);
        sweep(
          [
            tip(x, -0.47, z),
            tip(x + 0.051, -0.716, z + 0.055),
            tip(x + 0.327, -0.62 - length * 0.45, z + 0.167),
            tip(x + 0.957 + curl, -0.51 - length * 0.69, z + 0.215 + curl),
            tip(x + 1.52 + curl, -0.485 - length * 0.52 + curl, z + 0.224),
          ],
          k % 3 ? 0.025 : 0.049,
          14,
          22,
          6,
        );
      }
      for (let k = 0; k < 10; k++) {
        const y = 0.43 - k * 0.087,
          z = 0.37 + 0.14 * sin(k * 0.32);
        sweep(
          [
            tip(-4.016, y, z),
            tip(-3.61, y * 1.12, 0.62),
            tip(-3.04, y * 1.97, 0.81),
            tip(-2.39 + 0.27 * sin(k * 2.6), y * 2.45 + 0.23 * cos(k), 0.74 + 0.25 * cos(k * 0.56)),
          ],
          0.152,
          k % 4 ? 15 : 12,
          18,
        );
      }
      skin(20, 10, 4, (u, a) => [
        3.59 + 1.79 * u + 0.32 * sin(PI * u) * cos(a),
        s * (0.5 * u + 0.32 * sin(PI * u) * cos(a)),
        0.068 * sin(a) * (1 - u),
      ]);
    }
    for (let j = 0; j < 34; j++) {
      const v = j / 34,
        r = pow(1 - v, 0.62);
      skin(8, 6, j % 3 ? 4 : 2, (u, a) => [
        -3.82 + v * 8.11 + u * 0.72 + 0.209 * cos(a) * (1 - u),
        (0.22 + (0.56 + 0.121 * sin(j)) * u) * r,
        0.081 * sin(a) * (1 - u),
      ]);
    }
  } else marineGeometry(species, skin, oval, eye);
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
  g.setAttribute("pattern", new T.Float32BufferAttribute(styles, 4));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}
