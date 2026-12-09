export const floorScale = 1.27;
export const heightScale = 1.10;
export const roomHalfWidth = 10 * floorScale;
export const roomHalfDepth = 6 * floorScale;
export const windowFace = -roomHalfDepth + .08;

// The west observatory terminates in a glazed half ellipse. Dimensions are
// in the same architectural coordinates as the original 20 × 12 lounge.
export const westSpring = -30;
export const westRadius = 5.2;
export const court = { x: -21.2, rx: 7.65, rz: 4.50, steps: 5, inset: .078, rise: .17 };

export function insideResidence(x: number, z: number) {
  const u = x / floorScale, v = z / floorScale, margin = .3 / floorScale;
  if (u > 10 - margin || Math.abs(v) >= 6 - margin) return false;
  if (u >= westSpring) return true;
  return ((u - westSpring) / (westRadius - margin)) ** 2 + (v / (6 - margin)) ** 2 < 1;
}

// True when (x, z) lies under the building's footprint grown by `pad` metres: whatever the
// coast plants there would push up through the floor.
export function underResidence(x: number, z: number, pad = 0) {
  const u = x / floorScale, v = z / floorScale, m = pad / floorScale;
  if (u > 10 + m || Math.abs(v) > 6 + m) return false;
  if (u >= westSpring) return true;
  return ((u - westSpring) / (westRadius + m)) ** 2 + (v / (6 + m)) ** 2 < 1;
}

export function courtFloorHeight(x: number, z: number) {
  const r = Math.hypot((x / floorScale - court.x) / court.rx, z / (floorScale * court.rz));
  return -heightScale * court.rise * Math.min(court.steps, Math.max(0, Math.ceil((1 - r) / court.inset)));
}
// The coast outside is drawn this much larger than its modelled size, then lowered and moved
// seaward, so the lounge stands high above a broad beach and the whole surf zone shows from
// the middle of the room.
export const seaScale = 3;
export const seaDrop = 12;
export const seaPush = -21;
