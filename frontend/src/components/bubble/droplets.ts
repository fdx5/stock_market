import { MathUtils, Matrix3, Vector3, Vector4 } from "three";

export interface Drop {
  p: Vector3;
  v: Vector3;
  impact: Vector3;
  seed: number;
  r: number;
  targetR: number;
  skin: Skin;
  wobble: number;
  age: number;
}

const normal = new Vector3();
const axes = ["x", "y", "z"] as const;

// Independent oscillations on each axis let a second impact blend into
// the first one. Each impulse contracts along n and expands perpendicular
// to n. The trace is zero, preserving volume to first order.
export class Skin {
  touching = 0;
  previous = 0;
  strain = new Matrix3().multiplyScalar(0);
  pull = new Vector3();
  private pullVelocity = new Vector3();
  private rate = new Matrix3().multiplyScalar(0);
  // Outward plane normals and fractional indentation for the three deepest contacts.
  pads = Array.from({ length: 3 }, () => new Vector4(0, 0, 0, 0));

  press(n: Vector3, sign: number, depth: number, kick: number) {
    let pad = this.pads[0];
    for (let i = 1; i < 3; i++) if (this.pads[i].w < pad.w) pad = this.pads[i];
    if (depth > pad.w) pad.set(n.x * sign, n.y * sign, n.z * sign, depth);
    const { x, y, z } = n;
    const v = this.rate.elements;
    v[0] += kick * (0.5 - 1.5 * x * x);
    v[4] += kick * (0.5 - 1.5 * y * y);
    v[8] += kick * (0.5 - 1.5 * z * z);
    v[1] = v[3] -= kick * 1.5 * x * y;
    v[2] = v[6] -= kick * 1.5 * x * z;
    v[5] = v[7] -= kick * 1.5 * y * z;
  }

  // Surface tension lags the pointer. On release the pulled tip rebounds
  // through centre, independently of the body's translational momentum.
  stretch(dt: number, extension: Vector3 | null, radius: number) {
    if (!extension && this.pull.lengthSq() + this.pullVelocity.lengthSq() < 1e-8) return;
    const v = this.pullVelocity;
    const stiffness = extension ? 740 : 410;
    if (extension) {
      const scale = Math.min(0.26 / radius, 0.19 / Math.max(0.001, extension.length()));
      v.addScaledVector(extension, scale * stiffness * dt);
    }
    v.addScaledVector(this.pull, -stiffness * dt);
    v.multiplyScalar(Math.exp(-(extension ? 28 : 9.5) * dt));
    this.pull.addScaledVector(v, dt);
  }

  settle(dt: number, frequency: number) {
    const v = this.rate.elements, m = this.strain.elements;
    let power = 0;
    for (let i = 0; i < 9; i++) {
      v[i] -= (frequency * frequency * m[i] + 8.6 * v[i]) * dt;
      m[i] += v[i] * dt;
      power += m[i] * m[i];
    }
    // Limit simultaneous compressions without changing their principal axes.
    if (power > 0.081) this.strain.multiplyScalar(Math.sqrt(0.081 / power));
  }
}

type Contact = (drop: Drop, normal: Vector3, strength: number, wall: boolean) => void;

// Velocities are scene units per second. The depth of the current is limited
// so that a small company can't spend an entire orbit behind a larger one.
export class Droplets {
  constructor(private onContact?: Contact) {}
  half = new Vector3(700, 450, 90);
  unit = 90;
  held: Drop | null = null;
  target = new Vector3();
  private time = 0;
  private accumulator = 0;

  // Settle the cap-ranked lenses around the leader. Sample the largest
  // remaining openings in screen space, then separate near-tangent pairs.
  // This is recomputed only on a resize, rank change or market switch.
  clustered = true;
  private anchors: Vector3[] = [];

  arrange(drops: Drop[]) {
    this.anchors = [];
    const half=this.half;
    for (const [i,o] of drops.entries()) {
      const a=new Vector3();
      const rx=Math.max(0,half.x-o.targetR*1.04);
      const ry=Math.max(0,half.y-o.targetR*1.04);
      let best=-Infinity;
      for(let j=0;j<(i===0?1:520);j++) {
        const angle=j*2.39996323+i*.49;
        const distance=Math.sqrt(j/520);
        const x=Math.cos(angle)*rx*distance*1.37;
        const y=Math.sin(angle)*ry*distance*1.37;
        if(Math.abs(x)>rx || Math.abs(y)>ry) continue;
        let gap=2;
        for(let k=0;k<i;k++){
          const b=this.anchors[k];
          gap=Math.min(gap,Math.hypot(x-b.x,y-b.y)/(o.targetR+drops[k].targetR));
        }
        const score=Math.min(gap,1.28)-.052*distance+.055*Math.cos(angle-i*2.4);
        if(score>best){
          a.set(x,y,half.z*(i===0?.72:i===1?.36:.63*Math.cos(i*2.87)-.23));
          best=score;
        }
      }
      this.anchors.push(a);
    }
    for(let pass=0;pass<48;pass++){
      for(let i=1;i<drops.length;i++){
        const p=this.anchors[i], r=drops[i].targetR;
        for(let j=0;j<i;j++){
          const q=this.anchors[j];
          const dx=p.x-q.x,dy=p.y-q.y,dist=Math.hypot(dx,dy)||.001;
          const space=(r+drops[j].targetR)*(j<3?1.19:1.095);
          if(dist>=space)continue;
          const amount=(space-dist)/dist*.82;
          const share=j===0?1:.58;
          p.x+=dx*amount*share; p.y+=dy*amount*share;
          q.x-=dx*amount*(1-share); q.y-=dy*amount*(1-share);
        }
        const x=Math.max(0,half.x-r*1.06),y=Math.max(0,half.y-r*1.06);
        p.x=MathUtils.clamp(p.x,-x,x);
        p.y=MathUtils.clamp(p.y,-y,y);
      }
    }
  }

  place(drops: Drop[]) {
    this.arrange(drops);
    drops.forEach((o,i)=>{
      o.p.copy(this.anchors[i]);
      o.v.set(0,0,0);
    });
  }

  advance(drops: Drop[], seconds: number, hovered: number | null) {
    this.accumulator += Math.min(seconds, 0.06);
    const dt = 1 / 120;
    while (this.accumulator >= dt) {
      this.accumulator -= dt;
      this.time += dt;
      this.step(drops, dt, hovered);
    }
  }

  // A short spring contact replaces the instantaneous hard-sphere bounce.
  // Stiffness increases near the compression limit, particularly on fast throws.
  private pressure(depth: number, closing: number, radius: number, dt: number) {
    const omega = 17 * MathUtils.clamp(Math.sqrt(this.unit / radius), 0.79, 1.26);
    const strain = depth / radius;
    return dt * Math.max(0, omega * omega * depth * (1 + 18 * strain * strain) + 0.19 * omega * closing);
  }

  private touch(o: Drop, sign: number, depth: number, dv: number, approach: number, contact: number, wall = false) {
    o.skin.press(normal, sign, depth / o.r, Math.min(0.83, 1.62 * dv / o.r));
    // One pulse on entry, even if the pointer holds a drop against a wall.
    // The board has 20 companies plus the four edges.
    const bit = 1 << contact;
    o.skin.touching |= bit;
    if (o.skin.previous & bit) return;
    const energy = Math.min(1, approach / (1.85 * this.unit));
    if (energy < 0.15 || o.age < 0.105 || energy < o.wobble * 0.6) return;
    o.impact.copy(normal).multiplyScalar(sign);
    o.wobble = energy;
    o.age = 0;
    if (energy > 0.34 && (wall || sign > 0)) this.onContact?.(o, normal, energy, wall);
  }

  private step(drops: Drop[], dt: number, hovered: number | null) {
    const t = this.time;
    for (let i = 0; i < drops.length; i++) {
      const o = drops[i],
        s = o.seed,
        { p, v } = o;
      o.skin.previous = o.skin.touching;
      o.skin.touching = 0;
      for (const pad of o.skin.pads) pad.w = 0;
      o.r += (o.targetR - o.r) * (1 - Math.exp(-dt * 5.4));
      // Curling currents of different wavelengths, with slower acceleration
      // for the big drops. A grab applies a damped force rather than teleporting.
      const speed = this.unit * MathUtils.clamp(Math.sqrt(this.unit / o.targetR), 0.68, 1.22);
      const phase = 0.59 * t + s * 3.2 + 0.88 * Math.sin(0.94 * t + s);
      const fx = Math.cos(phase) + 0.61 * Math.sin((p.y / this.unit) * 0.85 - t * 0.82 + s);
      const fy = Math.sin(phase * 1.23) + 0.56 * Math.cos((p.x / this.unit) * 0.64 + 0.57 * t + s);
      if (o === this.held) {
        // The tether may press into the edge, but cannot wind up offscreen.
        for (const axis of axes) {
          const reach = axis === "z" ? this.half.z : Math.max(1, this.half[axis] - 0.77 * o.r);
          normal[axis] = MathUtils.clamp(this.target[axis], -reach, reach) - p[axis];
        }
        o.skin.stretch(dt, normal, o.r);
        v.addScaledVector(normal, dt * 625).multiplyScalar(Math.exp(-dt * 36));
        v.clampLength(0, 8 * this.unit);
      } else {
        o.skin.stretch(dt, null, o.r);
        const anchor=this.anchors[i];
        if (this.clustered && anchor) {
          const amplitude=this.unit*(i===0?.038:.102);
          const spring=1-Math.exp(-dt*3.3);
          v.x+=((anchor.x+amplitude*fx-p.x)*1.22-v.x)*spring;
          v.y+=((anchor.y+amplitude*fy-p.y)*1.22-v.y)*spring;
          v.z+=((anchor.z+amplitude*Math.sin(t*.7+s)-p.z)*1.6-v.z)*spring;
        } else {
          v.x += (speed * fx - v.x) * dt * 0.93;
          v.y += (speed * fy - v.y) * dt * 0.93;
          v.z += (Math.sin(0.72 * t + s * 7) * this.half.z * 0.74 - p.z) * dt * 2.7 - v.z * dt * 2;
        }
        if (i === hovered) v.multiplyScalar(Math.exp(-dt * 4));
        v.clampLength(0, 6 * this.unit);
      }
      p.addScaledVector(v, dt);
      for (const axis of axes) {
        const extent = axis === "z" ? this.half.z : Math.max(1, this.half[axis] - o.r);
        const direction = Math.sign(p[axis]);
        if (Math.abs(p[axis]) <= extent) continue;
        const approach = direction * v[axis];
        if (axis === "z") {
          p.z = direction * extent;
          if (approach > 0) v.z *= -0.48;
          continue;
        }
        normal.set(0, 0, 0);
        normal[axis] = direction;
        const depth = Math.min(0.28 * o.r, Math.abs(p[axis]) - extent);
        p[axis] = direction * (extent + depth);
        const dv = this.pressure(depth, approach, o.r, dt);
        v[axis] -= direction * dv;
        this.touch(o, 1, depth, dv, approach, drops.length + (axis === "x" ? 0 : 2) + (direction > 0 ? 1 : 0), true);
      }
    }
    for (let i = 0; i < drops.length; i++) {
      const a = drops[i];
      for (let j = i + 1; j < drops.length; j++) {
        const b = drops[j];
        normal.subVectors(b.p, a.p);
        // A shallow layer of displaced water limits occlusion in depth.
        normal.z *= this.clustered ? .15 : .56;
        const contact = a.r + b.r;
        const squared = normal.lengthSq();
        if (squared >= contact * contact) continue;
        const distance = Math.sqrt(squared);
        if (distance < 0.0001) normal.set(1, 0, 0);
        else normal.multiplyScalar(1 / distance);
        // Effective mass follows projected area. The pointer acts as a
        // heavier body but can still yield to a large incoming drop.
        const ma = a.r * a.r * (a === this.held ? 5 : 1);
        const mb = b.r * b.r * (b === this.held ? 5 : 1);
        const wa = mb / (ma + mb),
          wb = 1 - wa;
        const radius = Math.min(a.r, b.r);
        const depth = Math.min(contact - distance, radius * 0.43);
        const excess = contact - distance - depth;
        // Only project the excess for a resize, coincident spawn or hard squeeze.
        a.p.addScaledVector(normal, -excess * wa);
        b.p.addScaledVector(normal, excess * wb);
        const closing = a.v.dot(normal) - b.v.dot(normal);
        const impulse = this.pressure(depth, closing, radius, dt);
        a.v.addScaledVector(normal, -impulse * wa);
        b.v.addScaledVector(normal, impulse * wb);
        // The smaller drop yields further, independently of pointer mass.
        this.touch(a, 1, depth * b.r / contact, impulse * wa, closing, j);
        this.touch(b, -1, depth * a.r / contact, impulse * wb, closing, i);
      }
    }
    for (const o of drops) {
      o.skin.settle(dt, 17 * MathUtils.clamp(Math.sqrt(this.unit / o.targetR), 0.76, 1.25));
      o.wobble *= Math.exp(-dt * 3.8);
      o.age += dt;
    }
  }
}
