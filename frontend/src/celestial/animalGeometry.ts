import * as T from "three";
import type { Species } from "./route";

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
  } else {
    skin(108, 28, 0, (u, a) => {
      const r = 0.398 * pow(1 - u, 0.62) * (1 - 0.16 * cos(13 * u));
      return [-3.8 + 8.54 * u, r * sin(a), r * cos(a)];
    });
    oval([-3.86, 0, 0], [0.67, 0.429, 0.45], 0, 14);
    oval([-4.36, -0.075, 0], [0.54, 0.218, 0.334], 0, 12);
    oval([-4.35, -0.236, 0], [0.487, 0.104, 0.283], 1);
    for (const s of [-1, 1]) {
      eye(-4.17, 0.113, 0.361 * s, 0.115);
      oval([-4.714, 0.066, 0.142 * s], [0.074, 0.048, 0.055], 3, 5);
      for (let i = 0; i < 3; i++) {
        skin(16, 8, 2, (u, a) => [
          -3.86 + 0.34 * i + (0.96 - 0.19 * i) * u,
          0.245 + 0.17 * i + (0.88 - 0.28 * i) * u * u + 0.1 * cos(a) * (1 - u),
          s * (0.22 + 0.19 * u + 0.098 * sin(a) * (1 - u)),
        ]);
      }
      skin(44, 6, 2, (u, a) => [
        -4.65 + 3.31 * u,
        -0.11 + 0.29 * sin(u * 8) + 0.029 * cos(a) * (1 - u),
        s * (0.22 + u * 1.13 + 0.029 * sin(a) * (1 - u)),
      ]);
      for (let j = 0; j < 6; j++) {
        skin(14, 8, 4, (u, a) => [
          -3.94 + j * 0.091 + 1.31 * u + 0.22 * sin(PI * u) * cos(a),
          0.22 - 0.11 * j + (0.62 - j * 0.22) * u + 0.043 * sin(a),
          s * (0.31 + 0.73 * u - 0.24 * u * u),
        ]);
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
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
  g.setAttribute("pattern", new T.Float32BufferAttribute(styles, 4));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}
