import { describe, expect, test } from "bun:test";
import { clamp, holdInside, lerp, spring, stepSpring } from "./springs";

const FRAME = 1 / 60;

function settle(k: number, c: number): { frames: number; peak: number } {
  const s = spring(k, c);
  s.t = 1;
  let frames = 0;
  let peak = 0;
  while (stepSpring(s, FRAME) && frames < 600) {
    frames += 1;
    peak = Math.max(peak, s.x);
  }
  return { frames, peak };
}

describe("springs", () => {
  test("a spring reaches its target and comes to rest", () => {
    const s = spring(150, 21);
    s.t = 1;
    let moving = true;
    let frames = 0;
    while (moving && frames < 600) {
      moving = stepSpring(s, FRAME);
      frames += 1;
    }
    expect(moving).toBe(false);
    expect(s.x).toBe(1);
    expect(s.v).toBe(0);
    expect(frames).toBeLessThan(120);
  });

  test("the shelf's springs settle inside a second and overshoot only a little", () => {
    const tip = settle(420, 30);
    const fly = settle(150, 21);
    const cover = settle(105, 18);
    for (const { frames, peak } of [tip, fly, cover]) {
      expect(frames).toBeLessThan(70);
      expect(peak).toBeLessThan(1.12);
    }
    expect(tip.frames).toBeLessThan(fly.frames);
  });

  test("a change of mind mid-way is just a new target", () => {
    const s = spring(150, 21);
    s.t = 1;
    for (let i = 0; i < 6; i += 1) {
      stepSpring(s, FRAME);
    }
    const partWay = s.x;
    expect(partWay).toBeGreaterThan(0.05);
    expect(partWay).toBeLessThan(0.95);
    s.t = 0;
    let frames = 0;
    while (stepSpring(s, FRAME) && frames < 600) {
      frames += 1;
    }
    expect(s.x).toBe(0);
  });

  test("snap lands at once for readers who asked for less motion", () => {
    const s = spring(105, 18);
    s.t = 1;
    expect(stepSpring(s, FRAME, true)).toBe(false);
    expect(s.x).toBe(1);
  });

  test("holdInside keeps a page inside the block and bounces it back a little", () => {
    const s = spring(105, 18, 1.1);
    s.v = 3;
    holdInside(s);
    expect(s.x).toBe(1);
    expect(s.v).toBeCloseTo(-0.45);
    const low = spring(105, 18, -0.2);
    low.v = -2;
    holdInside(low);
    expect(low.x).toBe(0);
    expect(low.v).toBeCloseTo(0.3);
  });

  test("lerp and clamp", () => {
    expect(lerp(10, 20, 0.25)).toBe(12.5);
    expect(clamp(1.5)).toBe(1);
    expect(clamp(-1)).toBe(0);
    expect(clamp(5, 2, 4)).toBe(4);
  });
});
