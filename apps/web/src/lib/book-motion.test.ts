import { describe, expect, test } from "bun:test";
import {
  aimBook,
  BASE_LEAVES,
  bookMotion,
  bookSize,
  gapLean,
  leafGap,
  leafShade,
  leafWindow,
  neighbourAim,
  placeBook,
  placeLeaf,
  placeShelfBook,
  stepBook,
} from "./book-motion";

const FRAME = 1 / 60;

function run(m: ReturnType<typeof bookMotion>, frames: number): number {
  let moved = 0;
  for (let i = 0; i < frames; i += 1) {
    if (stepBook(m, FRAME)) {
      moved += 1;
    }
  }
  return moved;
}

describe("the size of an open book", () => {
  test("a desktop gets a two-page spread, a phone one page", () => {
    const wide = bookSize(1280, 900);
    expect(wide.one).toBe(false);
    expect(wide.H).toBe(660);
    expect(wide.W).toBeCloseTo(455.4);
    const narrow = bookSize(390, 844);
    expect(narrow.one).toBe(true);
    expect(narrow.W).toBeLessThanOrEqual(390 - 36);
    expect(narrow.H).toBeLessThanOrEqual(844 - 112);
  });

  test("a spread that would not fit side by side is scaled down", () => {
    const laptop = bookSize(900, 700);
    expect(laptop.W * 2).toBeLessThanOrEqual(900 - 60);
    expect(laptop.H).toBeCloseTo(laptop.W / 0.69);
  });

  test("leaves fit the block however many there are", () => {
    expect(leafGap(BASE_LEAVES + 4, 70)).toBe(0.7);
    const year = leafGap(BASE_LEAVES + 366, 96);
    expect(year).toBeLessThan(0.7);
    expect(year * (BASE_LEAVES + 366 + 2)).toBeLessThanOrEqual(96);
  });
});

describe("where the book is", () => {
  const frame = {
    cov: 0,
    cx: 300,
    cy: 500,
    D: 180,
    leaves: 7,
    out: 0,
    pull: 0,
    s0: 0.35,
    size: bookSize(1280, 900),
    turn: 0,
    vh: 900,
    vw: 1280,
  };

  test("on the shelf it stands spine-on in its slot at the spine's scale", () => {
    const at = placeBook(frame);
    expect(at.el.startsWith("translate3d(300px,500px,")).toBe(true);
    expect(at.el).toContain("rotateY(90deg)");
    expect(at.el).toContain("scale3d(0.35,0.35,0.35)");
    expect(at.depth).toBe(180);
    expect(at.cover).toContain("rotateY(0deg)");
  });

  test("open, it faces the reader in the middle of the room above the bar", () => {
    const at = placeBook({ ...frame, cov: 1, out: 1, turn: 1 });
    const { W } = frame.size;
    expect(at.el.startsWith(`translate3d(${640 + W / 2}px,420px,`)).toBe(true);
    expect(at.el).toContain("rotateY(0deg)");
    expect(at.el).toContain("scale3d(1,1,1)");
    expect(at.thin).toBeCloseTo(0.26);
    expect(at.cover).toContain("rotateY(-180deg)");
  });

  test("on a phone the spread does not shift sideways", () => {
    const at = placeBook({
      ...frame,
      cov: 1,
      out: 1,
      size: bookSize(390, 844),
      turn: 1,
      vh: 844,
      vw: 390,
    });
    expect(at.el.startsWith("translate3d(195px,")).toBe(true);
  });

  test("leaves stack from the back and turn over to the front", () => {
    const unturned = placeLeaf(0, 7, 0, 60, 0.7);
    const turned = placeLeaf(0, 7, 1, 60, 0.7);
    expect(unturned).toBe("translateZ(34.9px) rotateY(0deg)");
    expect(turned).toBe("translateZ(30.7px) rotateY(-180deg)");
    expect(leafShade(0)).toBe(0);
    expect(leafShade(0.5)).toBeCloseTo(1);
  });

  test("a pointed-at book tips out and comes forward; neighbours lean", () => {
    expect(placeShelfBook(1, 0, 0)).toBe(
      "translate3d(0px,-3px,34px) rotateX(-9deg) rotateZ(0deg)"
    );
    expect(neighbourAim(1)).toEqual({ lean: 1.7, shift: 4 });
    expect(neighbourAim(-2)).toEqual({ lean: -0.35, shift: -1 });
    expect(neighbourAim(3)).toEqual({ lean: 0, shift: 0 });
    expect(gapLean(-1)).toBe(5.5);
    expect(gapLean(2)).toBe(0);
  });
});

describe("the order things move in", () => {
  test("out, then round, then the cover, then the blank leaves; pages stay put", () => {
    const m = bookMotion(4);
    let coverStartedAtTurn = -1;
    for (let i = 0; i < 180; i += 1) {
      stepBook(m, FRAME);
      if (coverStartedAtTurn < 0 && m.springs.cov.x > 0) {
        coverStartedAtTurn = m.springs.turn.x;
      }
    }
    expect(coverStartedAtTurn).toBeGreaterThan(0.74);
    expect(m.springs.out.x).toBe(1);
    expect(m.springs.turn.x).toBe(1);
    expect(m.springs.cov.x).toBe(1);
    for (let i = 0; i < BASE_LEAVES; i += 1) {
      expect(m.leaves[i]?.x).toBe(1);
    }
    expect(m.leaves[BASE_LEAVES]?.x).toBe(0);
  });

  test("the cover is open inside a second and home again in three quarters", () => {
    const m = bookMotion(4);
    let coverOpenAt = -1;
    let leavesOpenAt = -1;
    for (let i = 0; i < 120; i += 1) {
      stepBook(m, FRAME);
      if (coverOpenAt < 0 && m.springs.cov.x > 0.98) {
        coverOpenAt = i;
      }
      const blanks = m.leaves.slice(0, BASE_LEAVES);
      if (leavesOpenAt < 0 && blanks.every((leaf) => leaf.x > 0.98)) {
        leavesOpenAt = i;
      }
    }
    expect(coverOpenAt).toBeGreaterThan(0);
    expect(coverOpenAt).toBeLessThan(50);
    expect(leavesOpenAt).toBeLessThan(80);
    m.closing = true;
    let homeAt = -1;
    for (let i = 0; i < 120; i += 1) {
      stepBook(m, FRAME);
      if (homeAt < 0 && m.springs.out.x < 0.02) {
        homeAt = i;
      }
    }
    expect(homeAt).toBeGreaterThan(0);
    expect(homeAt).toBeLessThan(50);
  });

  test("turning a page moves one leaf, and back again", () => {
    const m = bookMotion(4);
    run(m, 120);
    m.page = 1;
    run(m, 120);
    expect(m.leaves[BASE_LEAVES]?.x).toBe(1);
    expect(m.leaves[BASE_LEAVES + 1]?.x).toBe(0);
    m.page = 0;
    run(m, 120);
    expect(m.leaves[BASE_LEAVES]?.x).toBe(0);
  });

  test("closing folds the leaves, shuts the cover, turns and goes home", () => {
    const m = bookMotion(4);
    run(m, 120);
    m.page = 2;
    run(m, 120);
    m.closing = true;
    let turnStartedAtCover = -1;
    let homeStartedAtTurn = -1;
    for (let i = 0; i < 240; i += 1) {
      stepBook(m, FRAME);
      if (turnStartedAtCover < 0 && m.springs.turn.x < 0.999) {
        turnStartedAtCover = m.springs.cov.x;
      }
      if (homeStartedAtTurn < 0 && m.springs.out.x < 0.999) {
        homeStartedAtTurn = m.springs.turn.x;
      }
    }
    expect(turnStartedAtCover).toBeLessThan(0.3);
    expect(homeStartedAtTurn).toBeLessThan(0.8);
    expect(m.springs.out.x).toBe(0);
    expect(m.springs.cov.x).toBe(0);
    for (const leaf of m.leaves) {
      expect(leaf.x).toBe(0);
    }
  });

  test("a change of mind while closing goes back out from where it is", () => {
    const m = bookMotion(2);
    run(m, 120);
    m.closing = true;
    run(m, 20);
    expect(m.springs.cov.x).toBeLessThan(1);
    m.closing = false;
    run(m, 150);
    expect(m.springs.cov.x).toBe(1);
    expect(m.springs.out.x).toBe(1);
  });

  test("a held leaf is left to the finger", () => {
    const m = bookMotion(2);
    run(m, 120);
    m.page = 1;
    m.held.add(BASE_LEAVES);
    const leaf = m.leaves[BASE_LEAVES];
    if (leaf) {
      leaf.x = 0.4;
    }
    run(m, 30);
    expect(m.leaves[BASE_LEAVES]?.x).toBe(0.4);
    m.held.clear();
    run(m, 120);
    expect(m.leaves[BASE_LEAVES]?.x).toBe(1);
  });

  test("under reduced motion the whole chain lands in one step", () => {
    const m = bookMotion(3);
    expect(stepBook(m, FRAME, true)).toBe(false);
    expect(m.springs.out.x).toBe(1);
    expect(m.springs.turn.x).toBe(1);
    expect(m.springs.cov.x).toBe(1);
    expect(m.leaves[BASE_LEAVES - 1]?.x).toBe(1);
    m.closing = true;
    stepBook(m, FRAME, true);
    expect(m.springs.out.x).toBe(0);
  });

  test("aimBook on its own only sets targets", () => {
    const m = bookMotion(1);
    aimBook(m);
    expect(m.springs.out.t).toBe(1);
    expect(m.springs.out.x).toBe(0);
    expect(m.springs.turn.t).toBe(0);
  });
});

describe("the leaves on the page", () => {
  test("a short volume mounts every leaf; a long one only those near the open page", () => {
    expect(leafWindow(0, 4)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    const year = leafWindow(200, 366);
    expect(year.slice(0, BASE_LEAVES)).toEqual([0, 1, 2]);
    expect(year).toContain(BASE_LEAVES + 200);
    expect(year).toContain(BASE_LEAVES + 199);
    expect(year).not.toContain(BASE_LEAVES + 100);
    expect(year.length).toBeLessThan(20);
    expect(leafWindow(365, 366).at(-1)).toBe(BASE_LEAVES + 365);
  });
});
