import * as THREE from "three";
import { mergeGeometries, toCreasedNormals } from "three/addons/utils/BufferGeometryUtils.js";

type Outline = [number, number][];
type Course = [height: number, radius: number];

// Unequal polygon faces give the spires long fracture planes. The shelf has a
// re-entrant notch where a slab has broken away on the seaward edge.
const blade: Outline = [[1,.13],[.65,.71],[-.13,.92],[-.79,.57],[-1,-.14],[-.51,-.84],[.27,-.97],[.76,-.55]];
const slab: Outline = [[1,.12],[.84,.80],[.32,.97],[-.30,.82],[-.83,.90],[-1,.20],[-.84,-.56],[-.36,-.88],[.02,-.57],[.31,-.94],[.81,-.71]];
const bladeCourses: Course[] = [[0,1.22],[.17,1.13],[.44,.90],[.53,.92],[.82,.63],[.96,.49],[1,.28]];
const slabCourses: Course[] = [[0,.91],[.24,1.0],[.32,1.01],[.40,.89],[.60,.92],[.68,1.0],[.87,.98],[1,.91]];

function block(outline: Outline, courses: Course[], size: number[], lean: number, seed: number) {
  const vertices: number[] = [], indices: number[] = [];
  const [width, height, depth] = size;
  const n = outline.length;
  for (const [level, radius] of courses) {
    for (let i = 0; i < n; i++) {
      const [x,z] = outline[i];
      const chip = 1 + .08 * Math.sin(i * 3.7 + seed) + .033 * Math.sin(i * 4.9 + level * 6.2 + seed);
      vertices.push(x * width * radius * chip + lean * level,
        level * height * (1 + .13*x - .07*z + .045*Math.sin(i*3.1+seed)),
        z * depth * radius * chip);
    }
  }
  for (let j=0; j<courses.length-1; j++) for (let i=0; i<n; i++) {
    const a = j*n+i, b = j*n+(i+1)%n;
    indices.push(a,a+n,b, b,a+n,b+n);
  }
  const cap = vertices.length / 3, ring = cap-n;
  vertices.push(lean,height*1.035,0);
  for (let i=0;i<n;i++) indices.push(cap,ring+(i+1)%n,ring+i);
  const raw = new THREE.BufferGeometry();
  raw.setAttribute("position",new THREE.Float32BufferAttribute(vertices,3));
  raw.setIndex(indices);
  const result = toCreasedNormals(raw, .50);
  raw.dispose();
  return result;
}

export function reefGeometry(spires: boolean) {
  // Each piece is [x, base y, z, half-width, height, half-depth, lean, yaw].
  const pieces = spires ? [
    [-1.45,-.54,.34,1.08,4.52,1.05,-.72,.19],
    [1.30,-.49,-.04,.83,3.34,.96,.57,-.32],
    [-2.63,-.44,.60,.87,1.53,.83,-.35,.37],
    [2.62,-.35,.37,.76,1.43,.68,.23,-.17],
    [-.42,-.58,-.05,1.34,1.14,1.24,-.08,.34],
    [-1.02,-.44,-1.16,1.05,.96,.66,-.18,-.33],
    [3.54,-.34,-.16,.50,.81,.53,.18,-.26],
  ] : [
    [-.52,-.32,.26,1.24,1.40,.75,.10,-.19],
    [.67,-.32,-.16,1.11,.98,.78,.14,-.16],
    [1.55,-.28,-.44,.74,.63,.57,.08,-.20],
    [-1.27,-.34,-.53,.67,.69,.54,.07,-.23],
    [.05,-.40,-.97,.98,.68,.45,.08,-.14],
  ];
  const parts = pieces.map(([x,y,z,w,h,d,lean,yaw],i) =>
    block(spires ? blade : slab, spires ? bladeCourses : slabCourses,[w,h,d],lean,i*2.73)
      .rotateY(yaw).translate(x,y,z));
  const merged = mergeGeometries(parts)!;
  parts.forEach(part => part.dispose());
  return merged;
}
