import { progressAt, rideSeconds, routeLength, timeAtDistance } from "./route";

// Speed follows smoothstep. Its integral gives the distance travelled even
// when a frame is late. Both ends have zero acceleration.
const ease = (u: number) => u * u * (3 - 2 * u);
const integral = (u: number) => u * u * u * (1 - .5 * u);

export class RailMotion {
  time = 0;
  distance = 0;
  speed = 0;
  private paused = true;
  private brake?: { start: number; speed: number; elapsed: number; duration: number };
  private launch?: { fraction: number; elapsed: number; duration: number };

  get moving() { return !this.paused || !!this.brake; }

  // Seeking is explicit. A jump while parked must not restart the train.
  seek(time: number, paused = this.paused) {
    this.brake = this.launch = undefined;
    this.time = time;
    this.paused = paused;
    const { s, v } = progressAt(time);
    this.distance = s;
    this.speed = paused ? 0 : v;
  }

  setPaused(paused: boolean) {
    if (paused === this.paused) return;
    this.paused = paused;
    const { s, v } = progressAt(this.time);
    if (paused) {
      this.launch = undefined;
      // Brake in metres, independent of hills and changes in the timetable.
      // Never coast past the terminal into the next trip.
      const duration = Math.min(2 + 3 * Math.min(1, this.speed / 83.33),
        2 * (routeLength - s) / Math.max(this.speed, .001));
      if (this.speed > 0 && duration > 0) {
        this.brake = { start: s, speed: this.speed, elapsed: 0, duration };
      } else this.speed = 0;
    } else {
      this.brake = undefined;
      // A second tap during braking starts from the current velocity.
      const fraction = v > 0 ? this.speed / v : 1;
      this.launch = { fraction, elapsed: 0, duration: 1.5 + 2.5 * Math.min(1, v / 83.33) };
    }
  }

  /** Return true on crossing the terminal, exactly once per lap. */
  advance(dt: number) {
    const b = this.brake;
    if (b) {
      b.elapsed += dt;
      const u = Math.min(1, b.elapsed / b.duration);
      const s = b.start + b.speed * b.duration * (u - integral(u));
      this.distance = Math.min(s, routeLength);
      this.time = timeAtDistance(this.distance);
      this.speed = b.speed * (1 - ease(u));
      if (u === 1) this.brake = undefined;
      return false;
    }
    if (this.paused) return false;

    let fraction = 1;
    const a = this.launch;
    if (a) {
      const before = a.elapsed / a.duration;
      a.elapsed += dt;
      const u = Math.min(1, a.elapsed / a.duration);
      // Scale route time only during the launch. Uninterrupted laps retain
      // the original five-minute timing, including the terminal approach.
      dt -= (1 - a.fraction) * a.duration * (u - before - (integral(u) - integral(before)));
      fraction = a.fraction + (1 - a.fraction) * ease(u);
      if (u === 1) this.launch = undefined;
    }
    this.time += dt;
    const arrived = this.time >= rideSeconds;
    if (arrived) this.time %= rideSeconds;
    const { s, v } = progressAt(this.time);
    this.distance = s;
    this.speed = v * fraction;
    return arrived;
  }
}
