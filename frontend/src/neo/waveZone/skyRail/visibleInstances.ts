import * as THREE from "three";

/** Compact immutable world-space placements into a reusable visible prefix.
 * The first three components of the first stream are the bounding centre.
 * Keep the backing arrays across turns so a stationary view uploads nothing. */
export function visibleInstances(
  geometry: THREE.InstancedBufferGeometry,
  streams: [name: string, source: Float32Array, stride: 3 | 4][],
  radius: number | Float32Array,
) {
  const [, centres, stride] = streams[0];
  const count = centres.length / stride;
  const selected = new Int32Array(count).fill(-1);
  const bounds = new THREE.Sphere();
  const outputs = streams.map(([name, source, size]) => {
    const buffer = new THREE.InstancedBufferAttribute(new Float32Array(source.length), size);
    buffer.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, buffer);
    return buffer;
  });
  geometry.instanceCount = 0;
  return (frustum: THREE.Frustum) => {
    let n = 0, first = count, last = 0;
    for (let i = 0; i < count; i++) {
      bounds.center.fromArray(centres, i * stride);
      bounds.radius = typeof radius === "number" ? radius : radius[i];
      if (!frustum.intersectsSphere(bounds)) continue;
      if (selected[n] !== i) {
        selected[n] = i;
        first = Math.min(first, n);
        last = n + 1;
        for (let j = 0; j < outputs.length; j++) {
          const source = streams[j][1], size = streams[j][2], k = i * size;
          if (size === 3) outputs[j].setXYZ(n, source[k], source[k+1], source[k+2]);
          else outputs[j].setXYZW(n, source[k], source[k+1], source[k+2], source[k+3]);
        }
      }
      n++;
    }
    if (last > first) {
      for (const buffer of outputs) {
        buffer.clearUpdateRanges();
        buffer.addUpdateRange(first * buffer.itemSize, (last - first) * buffer.itemSize);
        buffer.needsUpdate = true;
      }
    }
    geometry.instanceCount = n;
  };
}
