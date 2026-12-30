import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  ShaderMaterial,
  SphereGeometry,
} from "three";

// A curved curtain of historical prices. Each pair of vertices belongs to
// one real sample, from oldest on the left to newest on the right.
export class PriceRibbon extends Group {
  private sheet = new Mesh(
    new BufferGeometry(),
    new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      side: DoubleSide,
      forceSinglePass: true,
      blending: AdditiveBlending,
      uniforms: { uInk: { value: new Color() } },
      vertexShader: `
      attribute vec2 edge;
      varying vec2 vEdge;
      void main() {
        vEdge=edge;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
      fragmentShader: `
      uniform vec3 uInk;
      varying vec2 vEdge;
      void main(){
        float h=vEdge.y;
        float line=1.-smoothstep(.0,.014+fwidth(h),abs(h));
        float bar=1.-smoothstep(.0,.12,abs(fract(vEdge.x+.5)-.5));
        vec3 c=uInk*(.12+.18*bar+.58*exp(-h*13.))*exp(-h*2.);
        c+=mix(uInk,vec3(1.),.54)*line;
        gl_FragColor=vec4(c,1.);
      }`,
    }),
  );
  private tip = new Mesh(
    new SphereGeometry(0.027, 16, 12),
    new MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false }),
  );
  constructor() {
    super();
    this.visible = false;
    this.sheet.renderOrder = 9;
    this.tip.renderOrder = 10;
    this.add(this.sheet, this.tip);
  }
  plot(values: readonly number[], ink: Color) {
    const data = values.filter((v) => Number.isFinite(v) && v > 0);
    this.visible = data.length > 1;
    if (!this.visible) return;
    const low = Math.min(...data),
      range = Math.max(...data) - low;
    const vertices: number[] = [],
      edges: number[] = [],
      indices: number[] = [];
    data.forEach((v, i) => {
      const x = 3.14 * (i / (data.length - 1) - 0.5);
      const z = 1.06 - 0.38 * x * x;
      const y = -1.23 + 0.36 * (range ? (v - low) / range : 0.5);
      vertices.push(x, y + 0.022, z, x, -1.36, z);
      edges.push(i, -0.022, i, y + 1.36);
      const k = 2 * i;
      if (i) indices.push(k - 2, k - 1, k, k, k - 1, k + 1);
      if (i === data.length - 1) this.tip.position.set(x, y, z);
    });
    const geo = new BufferGeometry();
    geo.setAttribute("position", new BufferAttribute(new Float32Array(vertices), 3));
    geo.setAttribute("edge", new BufferAttribute(new Float32Array(edges), 2));
    geo.setIndex(indices);
    this.sheet.geometry.dispose();
    this.sheet.geometry = geo;
    this.sheet.material.uniforms.uInk.value.copy(ink);
    this.tip.material.color.copy(ink).lerp(new Color(0xffffff), 0.5);
  }
  dispose() {
    this.removeFromParent();
    this.sheet.geometry.dispose();
    this.sheet.material.dispose();
    this.tip.geometry.dispose();
    this.tip.material.dispose();
  }
}
