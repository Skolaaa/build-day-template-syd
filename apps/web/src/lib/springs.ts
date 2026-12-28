// One small spring, for everything on the shelf that moves. A spring has a
// target it is always heading for, so a movement can be reversed or taken
// over halfway through: nobody waits for an animation to finish before the
// next thing happens.

export interface Spring {
  /** Damping: how quickly the bounce dies away. */
  c: number;
  /** Stiffness: how hard it pulls toward the target. */
  k: number;
  /** Where it is heading. */
  t: number;
  /** Velocity, in units per second. */
  v: number;
  /** Where it is now. */
  x: number;
}

/** The integrator takes steps this long, whatever the frame rate. */
const SUBSTEP_SECONDS = 0.004;
/** Close enough to the target, and slow enough, to call it settled. */
const REST_DISTANCE = 0.0008;
const REST_SPEED = 0.008;
/** How much of its speed a spring keeps when it hits the end of its travel. */
const BOUNCE_BACK = 0.15;

export function spring(k: number, c: number, at = 0): Spring {
  return { c, k, t: at, v: 0, x: at };
}

/**
 * Moves the spring on by `dt` seconds. True while it is still moving. With
 * `snap` (reduced motion) it lands on its target at once.
 */
export function stepSpring(s: Spring, dt: number, snap = false): boolean {
  if (snap) {
    s.x = s.t;
    s.v = 0;
    return false;
  }
  for (let left = dt; left > 0; left -= SUBSTEP_SECONDS) {
    const h = Math.min(left, SUBSTEP_SECONDS);
    s.v += ((s.t - s.x) * s.k - s.v * s.c) * h;
    s.x += s.v * h;
  }
  if (Math.abs(s.t - s.x) < REST_DISTANCE && Math.abs(s.v) < REST_SPEED) {
    s.x = s.t;
    s.v = 0;
    return false;
  }
  return true;
}

/** Keeps a spring between 0 and 1: paper and board cannot pass through the block. */
export function holdInside(s: Spring): void {
  if (s.x < 0) {
    s.x = 0;
    s.v *= -BOUNCE_BACK;
  } else if (s.x > 1) {
    s.x = 1;
    s.v *= -BOUNCE_BACK;
  }
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function clamp(value: number, low = 0, high = 1): number {
  return Math.min(high, Math.max(low, value));
}
