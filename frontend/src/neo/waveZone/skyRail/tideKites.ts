import * as THREE from "three";
import { airGlsl, airUniforms } from "./air";
import { frameAt } from "./route";

/** A shoal of luminous rays rides the thermals. The wing roots lead each
 * stroke, then the wave travels out to the swept tips and down the tails. */
export function buildTideKites(scene: THREE.Scene, mobile: boolean) {
  const shape = new THREE.InstancedBufferGeometry();
  const points: number[] = [], triangles: number[] = [];
  const sheet = (cols: number, rows: number, part: number) => {
    const base = points.length / 3;
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
      const n = base + j * (cols + 1) + i;
      points.push(i * 2 / cols - 1, j / rows, part);
      if (i && j) triangles.push(n - 1, n, n - cols - 1, n - 1, n - cols - 1, n - cols - 2);
    }
  };
  sheet(mobile ? 24 : 44, mobile ? 9 : 15, 0);
  for (const side of [-1, 1]) sheet(1, 24, side);
  shape.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  shape.setIndex(triangles);
  const school = [
    [0, 0, 0, 1], [14, 5, -14, .65], [-13, -4, -23, .54],
    [22, 2, 9, .46], [-21, 8, -35, .68], [9, 13, -32, .44], [34, 11, -16, .38],
  ];
  shape.setAttribute("offset", new THREE.InstancedBufferAttribute(new Float32Array(school.flat()), 4));
  shape.instanceCount = school.length;
  const lift = { value: 0 }, tint = { value: new THREE.Color() };
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, transparent: true, side: THREE.DoubleSide, depthWrite: false,
    uniforms: { ...airUniforms, lift, tint },
    vertexShader: `
      in vec4 offset; uniform float clock;
      out vec3 uvw, world; out float beat;
      void main(){
        float x = position.x, t = position.y, side = position.z;
        float w = abs(x);
        beat = clock * 1.82 + offset.x * .21;
        float wave = beat - 2.65*w - .94*t;
        float front = -.42 + .64*w*w - .12*exp(-abs(w-.13)*28.);
        float back = .32 + .24*w - .21*sqrt(w);
        vec3 p = vec3(x, (.36*sin(wave)+.09)*w*w + .12*(1.-w)*sin(t*3.14159), mix(front,back,t));
        p.y += .065*cos(beat-.94*t);
        if(side!=0.){
          p = vec3(side*(.065+.18*t) + .16*sin(beat*.64-5.*t)*t + x*(.016-.014*t),
                   .065*cos(beat-.94-4.*t)-.18*t + .08*sin(beat-7.*t)*t, .26+1.63*t);
        }
        p *= 10.5*offset.w;
        p += offset.xyz + vec3(2.6*sin(beat*.27), 3.*cos(beat*.48), 4.*sin(beat*.32));
        uvw = position;
        world = (modelMatrix*vec4(p,1.)).xyz;
        gl_Position = projectionMatrix*viewMatrix*vec4(world,1.);
      }`,
    fragmentShader: `precision highp float;
      ${airGlsl}
      uniform float lift; uniform vec3 tint;
      in vec3 uvw,world; in float beat; out vec4 o;
      void main(){
        float x=abs(uvw.x), y=uvw.y;
        float edge=exp(-min(y,1.-y)*26.) + .75*exp(-x*24.);
        float vein=pow(.5+.5*cos(52.*sqrt(x+.04)-4.*y),10.);
        float ripple=.5+.5*cos(beat*2.-x*9.-y*2.);
        vec3 colour=mix(vec3(.04,.16,.42),tint,.24+.43*ripple);
        colour+=tint*(edge*2.4+vein*ripple*.77);
        float fade=lift;
        if(uvw.z!=0.) { colour=tint*(1.6+ripple); fade*=1.-y; }
        o=vec4(throughAir(colour,world),fade*.87);
      }`,
  });
  const mesh = new THREE.Mesh(shape, mat);
  mesh.name = "Sky Rail tidal rays"; mesh.frustumCulled = false; mesh.renderOrder = 8;
  mesh.matrixAutoUpdate = false;
  scene.add(mesh);
  const frame = new THREE.Matrix4(), pos = new THREE.Vector3();
  // The passages stay above the track and to one side of the vanishing point.
  const passages = [
    { start: 21, end: 32, side: -1, colour: 0x51edff },
    { start: 106, end: 128, side: 1, colour: 0x6dffda },
    { start: 229, end: 249, side: -1, colour: 0xffbc72 },
    { start: 348, end: 364, side: 1, colour: 0x9eccff },
  ];
  return {
    update(time: number, s: number) {
      const pass = passages.find(p => time > p.start && time < p.end);
      mesh.visible = !!pass;
      if (!pass) return;
      const u = (time - pass.start) / (pass.end - pass.start);
      lift.value = THREE.MathUtils.smoothstep(u, 0, .19) * (1 - THREE.MathUtils.smoothstep(u, .78, 1));
      tint.value.setHex(pass.colour);
      frameAt(s + 118 - 82 * u, frame, 0);
      pos.set(pass.side * (28 + 11 * u), 31 + 10 * Math.cos(u * 6.28), 0).applyMatrix4(frame);
      mesh.matrix.makeRotationZ(pass.side * .26 * Math.sin(u * 6.28)).premultiply(frame).setPosition(pos);
      mesh.matrixWorldNeedsUpdate = true;
    },
    dispose() { scene.remove(mesh); shape.dispose(); mat.dispose(); },
  };
}
