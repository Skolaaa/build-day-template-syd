// How a book leaves the shelf and opens: the sizes, the transforms, and the
// order its parts move in. Pure, so the whole movement can be tested without
// a browser; the shelf controller feeds it springs and writes out transforms.
// The springs are the settings from "Making the shelf feel alive".

import {
  clamp,
  holdInside,
  lerp,
  type Spring,
  spring,
  stepSpring,
} from "./springs";

/** Blank leaves between the cover and the first page; they open with the cover. */
export const BASE_LEAVES = 3;

// ---------------------------------------------------------------- springs

/** A book on the shelf, pointed at: it tips out, and its neighbours lean. */
const TIP_STIFFNESS = 420;
const TIP_DAMPING = 30;
const LEAN_STIFFNESS = 260;
const LEAN_DAMPING = 17;
const SHIFT_STIFFNESS = 320;
const SHIFT_DAMPING = 26;
/** The travelling book: out to the middle, round to face you, open, pulled down. */
const OUT_STIFFNESS = 150;
const OUT_DAMPING = 21;
const TURN_STIFFNESS = 130;
const TURN_DAMPING = 19;
const COVER_STIFFNESS = 105;
const COVER_DAMPING = 18;
const PULL_STIFFNESS = 300;
const PULL_DAMPING = 28;
/** The blank leaves trail the cover, each a little softer than the last. */
const BASE_LEAF_STIFFNESS = 88;
const BASE_LEAF_STIFFNESS_STEP = 12;
const BASE_LEAF_DAMPING = 16;
/** A page being turned. */
const PAGE_STIFFNESS = 105;
const PAGE_DAMPING = 18.5;

export interface ShelfSprings {
  lean: Spring;
  shift: Spring;
  tip: Spring;
}

export function shelfSprings(): ShelfSprings {
  return {
    lean: spring(LEAN_STIFFNESS, LEAN_DAMPING),
    shift: spring(SHIFT_STIFFNESS, SHIFT_DAMPING),
    tip: spring(TIP_STIFFNESS, TIP_DAMPING),
  };
}

export interface BookSprings {
  /** The cover, 0 shut to 1 open. */
  cov: Spring;
  /** From the shelf to the middle of the screen. */
  out: Spring;
  /** Pixels the reader has pulled the open book down. */
  pull: Spring;
  /** From spine-on to face-on. */
  turn: Spring;
}

export function bookSprings(): BookSprings {
  return {
    cov: spring(COVER_STIFFNESS, COVER_DAMPING),
    out: spring(OUT_STIFFNESS, OUT_DAMPING),
    pull: spring(PULL_STIFFNESS, PULL_DAMPING),
    turn: spring(TURN_STIFFNESS, TURN_DAMPING),
  };
}

/** The spring for leaf `index`: blank leaves are looser than pages. */
export function leafSpring(index: number, at = 0): Spring {
  if (index < BASE_LEAVES) {
    return spring(
      BASE_LEAF_STIFFNESS - index * BASE_LEAF_STIFFNESS_STEP,
      BASE_LEAF_DAMPING,
      at
    );
  }
  return spring(PAGE_STIFFNESS, PAGE_DAMPING, at);
}

// ---------------------------------------------------------------- the chain

/** Each part waits for the one before it, going out and coming back. */
const TURN_AFTER_OUT = 0.14;
const OPEN_AFTER_TURN = 0.74;
const LEAF_AFTER_PREVIOUS = 0.13;
const SHUT_COVER_UNDER_LEAF = 0.8;
const UNTURN_UNDER_COVER = 0.3;
const GO_HOME_UNDER_TURN = 0.8;
/** Under reduced motion the whole chain lands in one frame: this many passes. */
const SNAP_PASSES = 9;

export interface BookMotion {
  closing: boolean;
  /** Leaves a finger is holding; they go where the finger says. */
  held: Set<number>;
  /** True while the whole book is in the reader's hand, being pulled. */
  heldBook: boolean;
  /** One spring per leaf, the blank ones first; 0 unturned, 1 turned. */
  leaves: Spring[];
  /** Which page is showing: this many pages are turned. */
  page: number;
  springs: BookSprings;
}

export function bookMotion(pages: number): BookMotion {
  const leaves: Spring[] = [];
  for (let i = 0; i < BASE_LEAVES + pages; i += 1) {
    leaves.push(leafSpring(i));
  }
  return {
    closing: false,
    held: new Set(),
    heldBook: false,
    leaves,
    page: 0,
    springs: bookSprings(),
  };
}

/** Going out: the middle first, then round, then open. */
function aimOut(b: BookSprings): void {
  b.out.t = 1;
  b.turn.t = b.out.x > TURN_AFTER_OUT ? 1 : 0;
  b.cov.t = b.turn.x > OPEN_AFTER_TURN ? 1 : 0;
}

/** Coming back: the cover shuts once the leaves are down, then it turns and goes home. */
function aimHome(b: BookSprings, first: Spring | undefined): void {
  if (!first || first.x < SHUT_COVER_UNDER_LEAF) {
    b.cov.t = 0;
  }
  const shut = b.cov.x < UNTURN_UNDER_COVER;
  if (shut) {
    b.turn.t = 0;
  }
  if (shut && b.turn.x < GO_HOME_UNDER_TURN) {
    b.out.t = 0;
  }
  b.pull.t = 0;
}

/** Sets every spring's target from where the others have got to. */
export function aimBook(m: BookMotion): void {
  const { springs: b, leaves } = m;
  const go = !m.closing;
  if (go) {
    aimOut(b);
  } else {
    const [first] = leaves;
    aimHome(b, first);
  }
  for (const [i, leaf] of leaves.entries()) {
    if (m.held.has(i)) {
      continue;
    }
    const want = go && i < BASE_LEAVES + m.page;
    const before = i === 0 ? b.cov.x : (leaves[i - 1]?.x ?? 0);
    const ready = i >= BASE_LEAVES || before > LEAF_AFTER_PREVIOUS;
    leaf.t = want && ready ? 1 : 0;
  }
}

/** Moves the leaves on; none can pass through the one before it. */
function stepLeaves(m: BookMotion, dt: number, snap: boolean): boolean {
  let moving = false;
  for (const [i, leaf] of m.leaves.entries()) {
    if (!m.held.has(i)) {
      moving = stepSpring(leaf, dt, snap) || moving;
    }
    holdInside(leaf);
    const lid = i === 0 ? m.springs.cov : m.leaves[i - 1];
    if (lid && leaf.x > lid.x) {
      leaf.x = lid.x;
      leaf.v = Math.min(leaf.v, lid.v);
    }
  }
  return moving;
}

/**
 * Moves the whole book on by `dt` seconds; true while anything still moves.
 * A leaf can never pass through the one before it, nor a cover the board.
 */
export function stepBook(m: BookMotion, dt: number, snap = false): boolean {
  const b = m.springs;
  let moving = false;
  const passes = snap ? SNAP_PASSES : 1;
  for (let pass = 0; pass < passes; pass += 1) {
    aimBook(m);
    for (const s of [b.out, b.turn, b.cov]) {
      moving = stepSpring(s, dt, snap) || moving;
    }
    holdInside(b.cov);
    if (!m.heldBook) {
      moving = stepSpring(b.pull, dt, snap) || moving;
    }
    moving = stepLeaves(m, dt, snap) || moving;
  }
  return moving || m.heldBook;
}

// ---------------------------------------------------------------- sizes

/** Narrower than this and the book opens one page at a time. */
const PHONE_WIDTH = 720;
const PHONE_MARGIN = 40;
const PHONE_SIDE = 36;
const PHONE_HEIGHT_RATIO = 1.5;
const PHONE_PAGE_RATIO = 0.72;
/** A page is this much wider than it is tall, roughly a hardback. */
const PAGE_RATIO = 0.69;
const MAX_HEIGHT = 660;
/** Room above and below the book for the bar and some air. */
const HEIGHT_MARGIN = 112;
const SPREAD_MARGIN = 60;

export interface BookSize {
  /** Height of one page, in pixels. */
  H: number;
  /** One page at a time, the cover swinging off the edge. */
  one: boolean;
  /** Width of one page, in pixels. */
  W: number;
}

export function bookSize(vw: number, vh: number): BookSize {
  const one = vw < PHONE_WIDTH;
  let H = Math.min(
    vh - HEIGHT_MARGIN,
    one ? (vw - PHONE_MARGIN) * PHONE_HEIGHT_RATIO : MAX_HEIGHT
  );
  let W = H * PAGE_RATIO;
  if (one) {
    W = Math.min(vw - PHONE_SIDE, H * PHONE_PAGE_RATIO);
  } else if (W * 2 > vw - SPREAD_MARGIN) {
    W = (vw - SPREAD_MARGIN) / 2;
    H = W / PAGE_RATIO;
  }
  return { H, one, W };
}

/** How far apart leaves sit in the block, thinner when a year has to fit the spine. */
const LEAF_GAP = 0.7;
const LEAF_GAP_MIN = 0.05;
const BLOCK_INSET = 2;

export function leafGap(leaves: number, depth: number): number {
  return Math.min(
    LEAF_GAP,
    Math.max(LEAF_GAP_MIN, (depth - BLOCK_INSET) / (leaves + 2))
  );
}

// ---------------------------------------------------------------- transforms

/** The bar along the bottom; the book sits centred in the room above it. */
const BAR_HEIGHT = 60;
/** Pulling the book down shrinks it a little, as if it were moving away. */
const PULL_SHRINK_PER_PX = 1 / 900;
const PULL_SHRINK_MAX = 0.3;
/** The block looks thinner seen face-on than edge-on. */
const TURNED_DEPTH = 0.26;
/** Degrees the book tilts back while it is on its way out. */
const OUT_TILT = 8;
const SPINE_ANGLE = 90;
const HALF_TURN = 180;

export interface BookFrame {
  /** The cover, 0 to 1. */
  cov: number;
  /** The slot on the shelf, its centre on screen. */
  cx: number;
  cy: number;
  /** Depth of the block in the book's own units. */
  D: number;
  /** How many leaves the block holds. */
  leaves: number;
  out: number;
  pull: number;
  /** The scale at which the book matches its spine on the shelf. */
  s0: number;
  size: BookSize;
  turn: number;
  vh: number;
  vw: number;
}

export interface BookPlacement {
  /** The cover's transform. */
  cover: string;
  /** The block's depth now, in the book's units. */
  depth: number;
  /** The whole book's transform. */
  el: string;
  gap: number;
  /** How much the block has thinned, 1 edge-on to 0.26 face-on. */
  thin: number;
}

export function placeBook(f: BookFrame): BookPlacement {
  const o = f.out;
  const t = f.turn;
  const c = clamp(f.cov);
  const shrink = 1 - clamp(f.pull * PULL_SHRINK_PER_PX, 0, PULL_SHRINK_MAX);
  const s = lerp(f.s0, 1, o) * shrink;
  const thin = lerp(1, TURNED_DEPTH, clamp(t));
  const depth = f.D * thin;
  const angle = lerp(SPINE_ANGLE, 0, t);
  const spread = f.size.one ? 0 : (c * f.size.W * s) / 2;
  const x = lerp(f.cx, f.vw / 2, o) + spread;
  const y = lerp(f.cy, (f.vh - BAR_HEIGHT) / 2, o) + f.pull;
  const z = -((f.size.W / 2) * s * Math.sin((angle * Math.PI) / HALF_TURN));
  const gap = leafGap(f.leaves, depth);
  return {
    cover: `translateZ(${depth / 2 + lerp(f.leaves + 1, -1, c) * gap}px) rotateY(${-HALF_TURN * c}deg)`,
    depth,
    el: `translate3d(${x}px,${y}px,${z}px) rotateX(${(1 - t) * o * OUT_TILT}deg) rotateY(${angle}deg) scale3d(${s},${s},${s})`,
    gap,
    thin,
  };
}

/** Where leaf `index` of `leaves` sits, `turned` of the way over. */
export function placeLeaf(
  index: number,
  leaves: number,
  turned: number,
  depth: number,
  gap: number
): string {
  const q = clamp(turned);
  return `translateZ(${depth / 2 + lerp(leaves - index, index + 1, q) * gap}px) rotateY(${-HALF_TURN * q}deg)`;
}

/** How deep the shadow across a turning leaf is: deepest half-way over. */
export function leafShade(turned: number): number {
  return Math.sin(Math.PI * clamp(turned));
}

// ---------------------------------------------------------------- on the shelf

/** A pointed-at book lifts a little, comes forward, and tips out at the top. */
const TIP_LIFT = 3;
const TIP_FORWARD = 34;
const TIP_DEGREES = 9;

export function placeShelfBook(
  tip: number,
  lean: number,
  shift: number
): string {
  return `translate3d(${shift}px,${-tip * TIP_LIFT}px,${tip * TIP_FORWARD}px) rotateX(${-tip * TIP_DEGREES}deg) rotateZ(${lean}deg)`;
}

/** The books either side of a pointed-at one lean away a degree or two. */
const NEIGHBOUR_LEAN = 1.7;
const NEIGHBOUR_SHIFT = 4;
const NEXT_LEAN = 0.35;
const NEXT_SHIFT = 1;
/** Neighbours of a gap slump into it. */
const GAP_LEAN = 5.5;

export function neighbourAim(distance: number): {
  lean: number;
  shift: number;
} {
  const apart = Math.abs(distance);
  const sign = Math.sign(distance);
  if (apart === 1) {
    return { lean: sign * NEIGHBOUR_LEAN, shift: sign * NEIGHBOUR_SHIFT };
  }
  if (apart === 2) {
    return { lean: sign * NEXT_LEAN, shift: sign * NEXT_SHIFT };
  }
  return { lean: 0, shift: 0 };
}

export function gapLean(distance: number): number {
  return Math.abs(distance) === 1 ? -distance * GAP_LEAN : 0;
}

// ---------------------------------------------------------------- the window

/** Leaves mounted behind and ahead of the open page; the rest are under the stacks. */
const WINDOW_BEHIND = 6;
const WINDOW_AHEAD = 8;

/**
 * Which leaves are on the page: the blank ones, and the pages near the open
 * one. The top of each stack is always among them, and the top is all that
 * shows, so a year of pages costs no more than a month.
 */
export function leafWindow(page: number, pages: number): number[] {
  const window: number[] = [];
  for (let i = 0; i < BASE_LEAVES; i += 1) {
    window.push(i);
  }
  const from = Math.max(0, page - WINDOW_BEHIND);
  const to = Math.min(pages, page + WINDOW_AHEAD);
  for (let j = from; j < to; j += 1) {
    window.push(BASE_LEAVES + j);
  }
  return window;
}
