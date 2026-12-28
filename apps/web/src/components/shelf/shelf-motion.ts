// The shelf in motion. One controller per bookcase drives every spring and
// writes the transforms itself, outside React: pointing at a book tips it
// and leans its neighbours, a finger slid along a row does the same, and a
// chosen book flies out, turns to face you, opens, and goes back into its
// own gap. React owns the markup; this owns where it is from frame to frame.

import type { Volume, VolumeLeaves } from "@repo/mongo/shared";
import {
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  BASE_LEAVES,
  type BookMotion,
  type BookSize,
  bookMotion,
  bookSize,
  gapLean,
  leafShade,
  leafSpring,
  neighbourAim,
  placeBook,
  placeLeaf,
  placeShelfBook,
  type ShelfSprings,
  shelfSprings,
  stepBook,
} from "#/lib/book-motion";
import { knock, rustle } from "#/lib/shelf-sound";
import { clamp, lerp, stepSpring } from "#/lib/springs";

/** A frame longer than this (a tab in the background) is treated as this long. */
const MAX_FRAME_SECONDS = 0.05;
/** A leaf this close to lying flat is at rest in its stack. */
const AT_REST = 0.001;
/** A finger that moves this far sideways is browsing the row, not tapping. */
const SCRUB_SLACK = 10;
/** Slack either side of a spine when a finger is run along the row. */
const SCRUB_REACH = 2;
/** A closing book this far home counts as back: its neighbours stand up. */
const NEAR_HOME = 0.35;
const LANDED = 0.006;
const LANDED_SPEED = 0.25;
/** How long after a finger chooses a book that the browser's click is ignored. */
const CLICK_MUTE_MS = 500;
/** A trackpad swept this far sideways turns a page; then it rests a moment. */
const WHEEL_TO_TURN = 90;
const WHEEL_REST_MS = 420;
/** Under reduced motion the book fades instead; this is the fade. */
const FADE_MS = 210;
/** The bar comes in over the last stretch of the way out. */
const BAR_RATE = 1.6;
const BAR_FROM = 0.6;
/** A drag has to go this far before it is one. */
const DRAG_SLACK = 8;
/** How much of the page's width a finger covers to turn a page over. */
const PAGE_DRAG_SPREAD = 1.5;
const PAGE_DRAG_ONE = 0.95;
/** Pulling the book up is resisted; pulling it down is not. */
const PULL_RESIST = 0.15;
const PULL_TO_CLOSE = 120;
const FLICK_TO_CLOSE = 0.6;
const FLICK_MIN = 24;
const PULL_VELOCITY = 600;
/** A page let go past this far, or flicked, finishes turning. */
const TURN_PAST = 0.45;
const TURN_BACK_PAST = 0.55;
const FLICK_TURN = 0.5;
const LEAF_FLICK = 1000;
const LEAF_FLICK_MAX = 6;
/** Under reduced motion a swipe this long turns the page; on the first page, a long one closes. */
const SWIPE_TURN = 30;
const SWIPE_CLOSE = 70;
/** On a phone a tap left of this much of the screen goes back. */
const TAP_BACK_ZONE = 0.35;
const AWAY = 10;
const BAR_HEIGHT = 60;
const VELOCITY_SMOOTHING = 0.5;
const COVER_SHADE = 0.3;
const LEAF_SHADE = 0.24;
const LEAF_SHADE_BACK = 0.7;
const RIFFLE_STRENGTH = 0.5;
const HALF_TURN_DEG = 90;

interface ShelfBook {
  col: number;
  drawn: string;
  el: HTMLElement;
  key: string;
  row: number;
  springs: ShelfSprings;
}

export interface FlyerHooks {
  onLanded: () => void;
  onPage: (page: number) => void;
}

interface LeafNode {
  drawn: string;
  el: HTMLElement;
  shades: HTMLElement[];
  shown: boolean;
}

type PartName = "back" | "bottom" | "cover" | "side" | "spine" | "top";

interface Flyer {
  coverShades: HTMLElement[];
  /** Depth of the block in the book's own units. */
  D: number;
  el: HTMLElement;
  /** Opened from the keyboard: focus goes back to the spine when it lands. */
  focus: boolean;
  hooks: FlyerHooks;
  key: string;
  leaves: Map<number, LeafNode>;
  motion: BookMotion;
  near: boolean;
  parts: Record<PartName, HTMLElement>;
  s0: number;
  size: BookSize;
  slot: HTMLElement;
  spineHeight: number;
  spineWidth: number;
}

interface Scrub {
  id: number;
  moved: boolean;
  row: number;
  x: number;
}

interface Drag {
  axis: "x" | "y" | null;
  flyer: Flyer;
  from: number;
  id: number;
  lastT: number;
  lastX: number;
  lastY: number;
  leaf: number | null;
  vx: number;
  vy: number;
  x: number;
  y: number;
}

function isMouse(event: PointerEvent): boolean {
  return event.pointerType === "mouse" || event.pointerType === "pen";
}

/** The volume key of the spine under an event, if any. */
function spot(event: Event): string | null {
  const { target } = event;
  if (!(target instanceof Element)) {
    return null;
  }
  return target.closest<HTMLElement>("[data-key]")?.dataset.key ?? null;
}

/** The leaf on top of each stack: the last one turned, and the first one not. */
function stackTops(leaves: { x: number }[]): { left: number; right: number } {
  let left = -1;
  let right = -1;
  for (const [index, leaf] of leaves.entries()) {
    if (leaf.x >= 1 - AT_REST) {
      left = index;
    } else if (leaf.x <= AT_REST && right === -1) {
      right = index;
    }
  }
  return { left, right };
}

function partOf(el: HTMLElement, name: PartName): HTMLElement {
  const part = el.querySelector<HTMLElement>(`[data-part="${name}"]`);
  if (!part) {
    throw new Error(`The book is missing its ${name}.`);
  }
  return part;
}

function listen<K extends keyof HTMLElementEventMap>(
  el: HTMLElement,
  type: K,
  handler: (event: HTMLElementEventMap[K]) => void
): () => void {
  el.addEventListener(type, handler);
  return () => el.removeEventListener(type, handler);
}

export class ShelfMotion {
  /** A book was chosen with a finger; React opens it. */
  onOpen: (key: string, viaKeyboard: boolean) => void = () => undefined;
  /** The book under the pointer changed; React shows its label. */
  onPoint: (key: string | null) => void = () => undefined;

  private active: Flyer | null = null;
  private bar: HTMLElement | null = null;
  private readonly books = new Map<string, ShelfBook>();
  private drag: Drag | null = null;
  private flyers: Flyer[] = [];
  private hover: string | null = null;
  private last = 0;
  /** A finger lifted off the row has chosen; the click that follows must not choose again. */
  private muteClicksUntil = 0;
  private order: ShelfBook[] = [];
  private raf = 0;
  private readonly reduce = window.matchMedia(
    "(prefers-reduced-motion: reduce)"
  );
  private scrim: HTMLElement | null = null;
  private scrub: Scrub | null = null;
  private section: HTMLElement | null = null;
  private stage: HTMLElement | null = null;
  private wheelSum = 0;
  private wheelRestUntil = 0;

  // -------------------------------------------------------------- the shelf

  /** Listens on the bookcase. Returns the function that stops everything. */
  attach(section: HTMLElement): () => void {
    this.section = section;
    const offs = [
      listen(section, "pointermove", this.onShelfMove),
      listen(section, "pointerleave", this.onShelfLeave),
      listen(section, "pointerdown", this.onShelfDown),
      listen(section, "pointerup", this.onShelfUp),
      listen(section, "pointercancel", this.onShelfCancel),
      listen(section, "contextmenu", this.onShelfMenu),
      listen(section, "click", this.onShelfClick),
      listen(section, "focusin", this.onShelfFocus),
      listen(section, "focusout", this.onShelfBlur),
    ];
    window.addEventListener("scroll", this.onScroll, { passive: true });
    window.addEventListener("resize", this.onResize);
    window.addEventListener("keydown", this.onKey);
    this.syncBooks();
    return () => {
      for (const off of offs) {
        off();
      }
      window.removeEventListener("scroll", this.onScroll);
      window.removeEventListener("resize", this.onResize);
      window.removeEventListener("keydown", this.onKey);
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.setInert(false);
      this.flyers = [];
      this.active = null;
      this.section = null;
    };
  }

  /** Reads the books off the page again: after a render, the rows may have changed. */
  syncBooks(): void {
    const { section } = this;
    if (!section) {
      return;
    }
    const seen = new Set<string>();
    const order: ShelfBook[] = [];
    const rows = Array.from(section.querySelectorAll(".shelf-books"));
    for (const [row, rowEl] of rows.entries()) {
      const spines = Array.from(
        rowEl.querySelectorAll<HTMLElement>("[data-key]")
      );
      for (const [col, el] of spines.entries()) {
        const { key } = el.dataset;
        if (!key) {
          continue;
        }
        seen.add(key);
        const book = this.books.get(key) ?? {
          col,
          drawn: "",
          el,
          key,
          row,
          springs: shelfSprings(),
        };
        book.col = col;
        book.el = el;
        book.row = row;
        this.books.set(key, book);
        order.push(book);
      }
    }
    for (const key of [...this.books.keys()]) {
      if (!seen.has(key)) {
        this.books.delete(key);
      }
    }
    this.order = order;
    for (const flyer of this.flyers) {
      const book = this.books.get(flyer.key);
      if (book) {
        flyer.slot = book.el;
        book.el.setAttribute("data-out", "");
      }
    }
  }

  rectOf(key: string): DOMRect | null {
    return this.books.get(key)?.el.getBoundingClientRect() ?? null;
  }

  /** The book under the pointer or finger, or none. */
  point(key: string | null): void {
    if (key === this.hover) {
      return;
    }
    if (this.hover) {
      this.books.get(this.hover)?.el.removeAttribute("data-tipped");
    }
    this.hover = key;
    if (key) {
      this.books.get(key)?.el.setAttribute("data-tipped", "");
    }
    this.aim();
    this.onPoint(this.active ? null : key);
  }

  /** Where every standing book wants to be. */
  private aim(): void {
    const snap = this.reduce.matches;
    const hovered = this.hover ? this.books.get(this.hover) : undefined;
    for (const book of this.order) {
      let lean = 0;
      let shift = 0;
      if (hovered && hovered.row === book.row && hovered !== book) {
        ({ lean, shift } = neighbourAim(book.col - hovered.col));
      }
      const slump = this.slumpFor(book);
      if (slump !== 0) {
        lean = slump;
      }
      book.springs.lean.t = snap ? 0 : lean;
      book.springs.shift.t = snap ? 0 : shift;
      // Under reduced motion a pointed-at book fades instead of tipping.
      book.springs.tip.t = !snap && book.key === this.hover ? 1 : 0;
    }
    this.wake();
  }

  /** Books either side of a gap slump into it until the book is nearly back. */
  private slumpFor(book: ShelfBook): number {
    for (const flyer of this.flyers) {
      const gap = this.books.get(flyer.key);
      if (!gap || gap.row !== book.row || gap === book) {
        continue;
      }
      const { closing, springs } = flyer.motion;
      if (closing && springs.out.x <= NEAR_HOME) {
        continue;
      }
      if (this.flyers.some((other) => other.key === book.key)) {
        continue;
      }
      const lean = gapLean(book.col - gap.col);
      if (lean !== 0) {
        return lean;
      }
    }
    return 0;
  }

  private keyAt(x: number, row: number): string | null {
    for (const book of this.order) {
      if (book.row !== row) {
        continue;
      }
      const rect = book.el.getBoundingClientRect();
      if (x >= rect.left - SCRUB_REACH && x <= rect.right + SCRUB_REACH) {
        return book.key;
      }
    }
    return this.hover;
  }

  private readonly onShelfMove = (event: PointerEvent) => {
    if (isMouse(event)) {
      this.point(spot(event));
      return;
    }
    const { scrub } = this;
    if (!scrub || scrub.id !== event.pointerId) {
      return;
    }
    if (Math.abs(event.clientX - scrub.x) > SCRUB_SLACK) {
      scrub.moved = true;
    }
    if (scrub.moved) {
      this.point(this.keyAt(event.clientX, scrub.row));
    }
  };

  private readonly onShelfLeave = (event: PointerEvent) => {
    if (isMouse(event)) {
      this.point(null);
    }
  };

  /** A finger on a spine tips it at once; slid along the row, it tips each in turn. */
  private readonly onShelfDown = (event: PointerEvent) => {
    if (isMouse(event)) {
      return;
    }
    const key = spot(event);
    const book = key ? this.books.get(key) : undefined;
    if (!(key && book)) {
      return;
    }
    this.scrub = {
      id: event.pointerId,
      moved: false,
      row: book.row,
      x: event.clientX,
    };
    this.section?.setPointerCapture(event.pointerId);
    this.point(key);
  };

  private readonly onShelfUp = (event: PointerEvent) => {
    const { scrub } = this;
    if (!scrub || scrub.id !== event.pointerId) {
      return;
    }
    this.scrub = null;
    const key = this.hover;
    this.point(null);
    if (key) {
      this.muteClicksUntil = performance.now() + CLICK_MUTE_MS;
      this.onOpen(key, false);
    }
  };

  private readonly onShelfClick = (event: MouseEvent) => {
    if (performance.now() < this.muteClicksUntil) {
      event.stopPropagation();
      event.preventDefault();
    }
  };

  private readonly onShelfCancel = () => {
    this.scrub = null;
    this.point(null);
  };

  private readonly onShelfMenu = (event: Event) => {
    if (this.scrub) {
      event.preventDefault();
    }
  };

  private readonly onShelfFocus = (event: FocusEvent) => {
    const { target } = event;
    if (
      target instanceof Element &&
      target.matches(":focus-visible") &&
      !this.active
    ) {
      this.point(spot(event));
    }
  };

  private readonly onShelfBlur = () => {
    this.point(null);
  };

  private readonly onScroll = () => {
    if (!this.scrub) {
      this.point(null);
    }
    if (this.flyers.length > 0) {
      this.wake();
    }
  };

  private readonly onResize = () => {
    for (const flyer of this.flyers) {
      this.sizeFlyer(flyer);
    }
    this.wake();
  };

  private readonly onKey = (event: KeyboardEvent) => {
    const flyer = this.active;
    if (!flyer) {
      return;
    }
    if (event.key === "Escape") {
      this.close();
    } else if (event.key === "ArrowRight") {
      this.go(1);
    } else if (event.key === "ArrowLeft" && flyer.motion.page > 0) {
      this.go(-1);
    } else {
      return;
    }
    event.preventDefault();
  };

  // ---------------------------------------------------------- the frame loop

  private wake(): void {
    if (!this.raf) {
      this.last = performance.now();
      this.raf = requestAnimationFrame(this.tick);
    }
  }

  private readonly tick = (now: number) => {
    this.raf = 0;
    const dt = Math.min(MAX_FRAME_SECONDS, (now - this.last) / 1000);
    this.last = now;
    const snap = this.reduce.matches;
    const shelfBusy = this.stepShelf(dt, snap);
    const { busy, dim, gone } = this.stepFlyers(dt, snap);
    if (this.scrim) {
      const dark = this.flyers.length > 0 && snap ? 1 : dim;
      this.scrim.style.opacity = String(dark);
    }
    if (this.bar) {
      const out = this.active?.motion.springs.out.x ?? 0;
      this.bar.style.opacity = String(
        this.active ? clamp(out * BAR_RATE - BAR_FROM) : 0
      );
    }
    if (gone) {
      this.aim();
    }
    this.stage?.classList.toggle("is-live", this.flyers.length > 0);
    if (shelfBusy || busy) {
      this.wake();
    }
  };

  /** Every standing book: true while any is still settling. */
  private stepShelf(dt: number, snap: boolean): boolean {
    let busy = false;
    for (const book of this.order) {
      const { lean, shift, tip } = book.springs;
      const tipping = stepSpring(tip, dt, snap);
      const leaning = stepSpring(lean, dt, snap);
      const shifting = stepSpring(shift, dt, snap);
      busy = busy || tipping || leaning || shifting;
      this.drawBook(book);
    }
    return busy;
  }

  /** Every book out of the shelf: how busy, how dark the scrim, whether one got home. */
  private stepFlyers(
    dt: number,
    snap: boolean
  ): { busy: boolean; dim: number; gone: boolean } {
    let busy = false;
    let dim = 0;
    let gone = false;
    for (const flyer of [...this.flyers]) {
      const { closing, springs } = flyer.motion;
      if (closing && snap) {
        continue;
      }
      const moving = stepBook(flyer.motion, dt, snap);
      const { out } = springs;
      if (closing && out.x < NEAR_HOME && !flyer.near) {
        flyer.near = true;
        gone = true;
      }
      if (!closing) {
        flyer.near = false;
      }
      this.placeFlyer(flyer);
      dim = Math.max(dim, clamp(out.x));
      busy = busy || moving;
      if (closing && out.x < LANDED && Math.abs(out.v) < LANDED_SPEED) {
        this.land(flyer);
        gone = true;
      }
    }
    return { busy, dim, gone };
  }

  private drawBook(book: ShelfBook): void {
    const { lean, shift, tip } = book.springs;
    const still = tip.x === 0 && lean.x === 0 && shift.x === 0 && tip.v === 0;
    const transform = still ? "" : placeShelfBook(tip.x, lean.x, shift.x);
    if (transform !== book.drawn) {
      book.el.style.transform = transform;
      book.drawn = transform;
    }
  }

  // ------------------------------------------------------- the travelling book

  /** Takes a book off the shelf into `el`, the stage's copy of it. */
  fly(
    key: string,
    el: HTMLElement,
    pages: number,
    focus: boolean,
    hooks: FlyerHooks
  ): void {
    const book = this.books.get(key);
    if (!book || this.flyers.some((candidate) => candidate.key === key)) {
      return;
    }
    if (this.active) {
      this.close();
    }
    const cover = partOf(el, "cover");
    const flyer: Flyer = {
      coverShades: Array.from(cover.querySelectorAll<HTMLElement>(".shade")),
      D: 1,
      el,
      focus,
      hooks,
      key,
      leaves: new Map(),
      motion: bookMotion(pages),
      near: false,
      parts: {
        back: partOf(el, "back"),
        bottom: partOf(el, "bottom"),
        cover,
        side: partOf(el, "side"),
        spine: partOf(el, "spine"),
        top: partOf(el, "top"),
      },
      s0: 1,
      size: bookSize(window.innerWidth, window.innerHeight),
      slot: book.el,
      spineHeight: book.el.offsetHeight,
      spineWidth: book.el.offsetWidth,
    };
    this.sizeFlyer(flyer);
    this.flyers.push(flyer);
    book.el.setAttribute("data-out", "");
    this.syncLeaves(key, el);
    this.begin(flyer);
  }

  /** A book on its way back, chosen again, comes back out from where it is. */
  reopen(key: string, focus: boolean): void {
    const flyer = this.flyers.find((candidate) => candidate.key === key);
    if (!flyer || flyer === this.active) {
      return;
    }
    if (this.active) {
      this.close();
    }
    flyer.motion.closing = false;
    flyer.motion.page = 0;
    flyer.focus = focus;
    flyer.hooks.onPage(0);
    this.begin(flyer);
  }

  private begin(flyer: Flyer): void {
    this.active = flyer;
    this.point(null);
    this.setInert(true);
    this.syncStage();
    this.fadeIn();
    rustle(RIFFLE_STRENGTH);
    this.aim();
    this.wake();
  }

  /** The number of pages changed (they arrived, or differ from the shelf's count). */
  setPages(key: string, pages: number): void {
    const flyer = this.flyers.find((candidate) => candidate.key === key);
    if (!flyer) {
      return;
    }
    const { leaves, page } = flyer.motion;
    const want = BASE_LEAVES + pages;
    while (leaves.length > want) {
      leaves.pop();
    }
    while (leaves.length < want) {
      const index = leaves.length;
      leaves.push(leafSpring(index, index < BASE_LEAVES + page ? 1 : 0));
    }
    flyer.motion.page = Math.min(page, Math.max(0, pages - 1));
    this.wake();
  }

  /** The leaves on the page changed: React mounts only the ones near the open page. */
  syncLeaves(key: string, el: HTMLElement): void {
    const flyer = this.flyers.find((candidate) => candidate.key === key);
    if (!flyer) {
      return;
    }
    const seen = new Set<number>();
    for (const node of el.querySelectorAll<HTMLElement>("[data-leaf]")) {
      const index = Number(node.dataset.leaf);
      seen.add(index);
      if (!flyer.leaves.has(index)) {
        flyer.leaves.set(index, {
          drawn: "",
          el: node,
          shades: Array.from(node.querySelectorAll<HTMLElement>(".shade")),
          shown: true,
        });
      }
    }
    for (const index of [...flyer.leaves.keys()]) {
      if (!seen.has(index)) {
        flyer.leaves.delete(index);
      }
    }
    this.placeFlyer(flyer);
  }

  private sizeFlyer(flyer: Flyer): void {
    flyer.size = bookSize(window.innerWidth, window.innerHeight);
    const { H, W } = flyer.size;
    flyer.s0 = flyer.spineHeight / H;
    flyer.D = flyer.spineWidth / flyer.s0;
    const { style } = flyer.el;
    style.width = `${W}px`;
    style.height = `${H}px`;
    style.margin = `${-H / 2}px 0 0 ${-W / 2}px`;
    style.setProperty("--H", `${H}px`);
    const { bottom, side, spine, top } = flyer.parts;
    spine.style.left = `${-flyer.spineWidth / 2}px`;
    spine.style.top = `${(H - flyer.spineHeight) / 2}px`;
    const edge = `left:0;width:${W - 2}px;height:${flyer.D}px`;
    top.style.cssText = `${edge};top:${-flyer.D / 2}px`;
    bottom.style.cssText = `${edge};top:${H - flyer.D / 2}px`;
    side.style.cssText = `top:0;height:${H}px;width:${flyer.D}px;left:${W - 2 - flyer.D / 2}px`;
  }

  private placeFlyer(flyer: Flyer): void {
    const rect = flyer.slot.getBoundingClientRect();
    const { cov, out, pull, turn } = flyer.motion.springs;
    const placed = placeBook({
      cov: cov.x,
      cx: rect.left + rect.width / 2,
      cy: rect.top + rect.height / 2,
      D: flyer.D,
      leaves: flyer.motion.leaves.length,
      out: out.x,
      pull: pull.x,
      s0: flyer.s0,
      size: flyer.size,
      turn: turn.x,
      vh: window.innerHeight,
      vw: window.innerWidth,
    });
    flyer.el.style.transform = placed.el;
    const { back, bottom, cover, side, spine, top } = flyer.parts;
    back.style.transform = `translateZ(${-placed.depth / 2}px)`;
    spine.style.transform = `rotateY(${-HALF_TURN_DEG}deg) scaleX(${placed.thin}) scale(${1 / flyer.s0})`;
    side.style.transform = `rotateY(${HALF_TURN_DEG}deg) scaleX(${placed.thin})`;
    const flat = `rotateX(${HALF_TURN_DEG}deg) scaleY(${placed.thin})`;
    top.style.transform = flat;
    bottom.style.transform = flat;
    cover.style.transform = placed.cover;
    const coverShade = String(leafShade(cov.x) * COVER_SHADE);
    for (const shade of flyer.coverShades) {
      shade.style.opacity = coverShade;
    }
    const count = flyer.motion.leaves.length;
    const { left, right } = stackTops(flyer.motion.leaves);
    for (const [index, node] of flyer.leaves) {
      const turned = flyer.motion.leaves[index]?.x ?? 0;
      // Only the top of each stack and a leaf on the move can be seen; the
      // rest are under them, and a buried leaf costs the compositor nothing.
      const moving = turned > AT_REST && turned < 1 - AT_REST;
      const shown = moving || index === left || index === right;
      if (shown !== node.shown) {
        node.el.style.visibility = shown ? "" : "hidden";
        node.shown = shown;
      }
      const transform = placeLeaf(
        index,
        count,
        turned,
        placed.depth,
        placed.gap
      );
      if (transform === node.drawn) {
        continue;
      }
      node.el.style.transform = transform;
      node.drawn = transform;
      const shade = leafShade(turned);
      const [front, backShade] = node.shades;
      if (front) {
        front.style.opacity = String(shade * LEAF_SHADE);
      }
      if (backShade) {
        backShade.style.opacity = String(shade * LEAF_SHADE * LEAF_SHADE_BACK);
      }
    }
  }

  private land(flyer: Flyer): void {
    this.flyers = this.flyers.filter((candidate) => candidate !== flyer);
    flyer.slot.removeAttribute("data-out");
    const book = this.books.get(flyer.key);
    if (book) {
      book.springs.tip.x = 0;
      book.springs.tip.v = 0;
    }
    if (!this.reduce.matches) {
      knock();
    }
    if (!this.active && flyer.focus) {
      flyer.slot.focus({ preventScroll: true });
    }
    flyer.hooks.onLanded();
    this.syncStage();
  }

  /** Puts the open book back. */
  close(): void {
    const flyer = this.active;
    if (!flyer) {
      return;
    }
    this.active = null;
    flyer.motion.closing = true;
    flyer.motion.page = 0;
    flyer.motion.held.clear();
    flyer.motion.heldBook = false;
    this.stage?.classList.remove("is-held");
    this.setInert(false);
    this.syncStage();
    if (this.reduce.matches) {
      const { stage } = this;
      if (stage) {
        stage.style.opacity = "0";
      }
      window.setTimeout(() => {
        if (flyer.motion.closing && this.flyers.includes(flyer)) {
          this.land(flyer);
          if (!this.active && stage) {
            stage.style.opacity = "";
          }
          this.aim();
        }
      }, FADE_MS);
    } else if (flyer.focus) {
      flyer.slot.focus({ preventScroll: true });
    }
    this.aim();
  }

  /** Turns `delta` pages, forward or back. */
  go(delta: number): void {
    const flyer = this.active;
    if (!flyer) {
      return;
    }
    const next = flyer.motion.page + delta;
    const pages = flyer.motion.leaves.length - BASE_LEAVES;
    if (next < 0 || next >= pages) {
      return;
    }
    flyer.motion.page = next;
    rustle(1);
    flyer.hooks.onPage(next);
    this.wake();
  }

  // ---------------------------------------------------------------- the stage

  /** The stage is the fixed layer the book travels in; the bar sits along its foot. */
  attachStage(
    stage: HTMLElement,
    scrim: HTMLElement,
    bar: HTMLElement
  ): () => void {
    this.stage = stage;
    this.scrim = scrim;
    this.bar = bar;
    const offs = [
      listen(stage, "pointerdown", this.onStageDown),
      listen(stage, "pointermove", this.onStageMove),
      listen(stage, "pointerup", this.onStageUp),
      listen(stage, "pointercancel", this.onStageUp),
      listen(stage, "wheel", this.onWheel),
    ];
    this.syncStage();
    this.fadeIn();
    return () => {
      for (const off of offs) {
        off();
      }
      this.stage = null;
      this.scrim = null;
      this.bar = null;
    };
  }

  /** Under reduced motion the stage fades in over the page instead of flying. */
  private fadeIn(): void {
    const { stage } = this;
    if (!(stage && this.reduce.matches && this.active)) {
      return;
    }
    stage.style.opacity = "0";
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        stage.style.opacity = "";
      });
    });
  }

  private syncStage(): void {
    const { stage } = this;
    if (!stage) {
      return;
    }
    stage.classList.toggle("is-live", this.flyers.length > 0);
    stage.classList.toggle("is-open", this.active !== null);
    if (this.active) {
      stage.focus({ preventScroll: true });
    }
  }

  /** A trackpad swept sideways across the open book turns its pages. */
  private readonly onWheel = (event: WheelEvent) => {
    if (!this.active || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) {
      return;
    }
    const now = performance.now();
    if (now < this.wheelRestUntil) {
      return;
    }
    this.wheelSum += event.deltaX;
    if (Math.abs(this.wheelSum) < WHEEL_TO_TURN) {
      return;
    }
    const direction = this.wheelSum > 0 ? 1 : -1;
    this.wheelSum = 0;
    this.wheelRestUntil = now + WHEEL_REST_MS;
    if (direction > 0 || this.active.motion.page > 0) {
      this.go(direction);
    }
  };

  /** Everything but the stage is inert while a book is in hand. */
  private setInert(on: boolean): void {
    document.documentElement.classList.toggle("has-open-book", on);
    for (const child of document.body.children) {
      if (!(child instanceof HTMLElement) || child.tagName === "SCRIPT") {
        continue;
      }
      if (child.hasAttribute("data-shelf-stage")) {
        continue;
      }
      child.inert = on;
    }
  }

  private readonly onStageDown = (event: PointerEvent) => {
    const flyer = this.active;
    if (!flyer || this.drag) {
      return;
    }
    const { target } = event;
    if (target instanceof Element && target.closest("button, a")) {
      return;
    }
    this.drag = {
      axis: null,
      flyer,
      from: 0,
      id: event.pointerId,
      lastT: event.timeStamp,
      lastX: event.clientX,
      lastY: event.clientY,
      leaf: null,
      vx: 0,
      vy: 0,
      x: event.clientX,
      y: event.clientY,
    };
    this.stage?.setPointerCapture(event.pointerId);
  };

  private readonly onStageMove = (event: PointerEvent) => {
    const { drag } = this;
    if (!drag || drag.id !== event.pointerId || drag.flyer !== this.active) {
      return;
    }
    const { flyer } = drag;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    const dt = Math.max(1, event.timeStamp - drag.lastT);
    drag.vx = lerp(
      drag.vx,
      (event.clientX - drag.lastX) / dt,
      VELOCITY_SMOOTHING
    );
    drag.vy = lerp(
      drag.vy,
      (event.clientY - drag.lastY) / dt,
      VELOCITY_SMOOTHING
    );
    drag.lastX = event.clientX;
    drag.lastY = event.clientY;
    drag.lastT = event.timeStamp;
    if (!drag.axis) {
      if (Math.hypot(dx, dy) < DRAG_SLACK) {
        return;
      }
      this.startDrag(drag, dx, dy);
    }
    if (this.reduce.matches) {
      return;
    }
    flyer.motion.heldBook = true;
    if (drag.leaf !== null) {
      const leaf = flyer.motion.leaves[drag.leaf];
      if (leaf) {
        const reach =
          flyer.size.W * (flyer.size.one ? PAGE_DRAG_ONE : PAGE_DRAG_SPREAD);
        leaf.x = clamp(drag.from - dx / reach);
        leaf.v = 0;
      }
    }
    if (drag.axis === "y") {
      flyer.motion.springs.pull.x = dy > 0 ? dy : dy * PULL_RESIST;
    }
    this.wake();
  };

  /** A drag has declared itself: sideways takes hold of a page, down takes hold of the book. */
  private startDrag(drag: Drag, dx: number, dy: number): void {
    drag.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
    this.stage?.classList.add("is-held");
    if (this.reduce.matches || drag.axis !== "x") {
      return;
    }
    const { motion } = drag.flyer;
    const pages = motion.leaves.length - BASE_LEAVES;
    const forward = dx < 0;
    const can = forward ? motion.page < pages - 1 : motion.page > 0;
    if (!can) {
      return;
    }
    const index = BASE_LEAVES + motion.page - (forward ? 0 : 1);
    drag.leaf = index;
    drag.from = motion.leaves[index]?.x ?? 0;
    motion.held.add(index);
  }

  private readonly onStageUp = (event: PointerEvent) => {
    const { drag } = this;
    if (!drag || drag.id !== event.pointerId) {
      return;
    }
    this.drag = null;
    this.stage?.classList.remove("is-held");
    const { flyer } = drag;
    flyer.motion.heldBook = false;
    if (drag.leaf !== null) {
      flyer.motion.held.delete(drag.leaf);
    }
    if (flyer !== this.active) {
      return;
    }
    if (event.type === "pointercancel") {
      this.wake();
      return;
    }
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.axis) {
      this.tap(flyer, event.clientX, event.clientY);
    } else if (drag.axis === "y") {
      this.dropPull(flyer, drag, dy);
    } else {
      this.dropTurn(flyer, drag, dx);
    }
  };

  /** A tap: off the book puts it back; the right of it turns forward, the left back. */
  private tap(flyer: Flyer, x: number, y: number): void {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const { H, W, one } = flyer.size;
    const away =
      !one &&
      (Math.abs(x - vw / 2) > W + AWAY ||
        Math.abs(y - (vh - BAR_HEIGHT) / 2) > H / 2 + AWAY);
    if (away) {
      this.close();
      return;
    }
    const middle = one ? vw * TAP_BACK_ZONE : vw / 2;
    if (x > middle) {
      this.go(1);
    } else if (flyer.motion.page > 0) {
      this.go(-1);
    }
  }

  private dropPull(flyer: Flyer, drag: Drag, dy: number): void {
    flyer.motion.springs.pull.v = drag.vy * PULL_VELOCITY;
    const flicked = drag.vy > FLICK_TO_CLOSE && dy > FLICK_MIN;
    if (dy > PULL_TO_CLOSE || flicked) {
      this.close();
    } else {
      this.wake();
    }
  }

  private dropTurn(flyer: Flyer, drag: Drag, dx: number): void {
    const direction = dx < 0 ? 1 : -1;
    const { motion } = flyer;
    if (drag.leaf !== null) {
      const leaf = motion.leaves[drag.leaf];
      if (!leaf) {
        return;
      }
      leaf.v = clamp(
        (-drag.vx * LEAF_FLICK) / flyer.size.W,
        -LEAF_FLICK_MAX,
        LEAF_FLICK_MAX
      );
      const q = leaf.x;
      const past =
        direction > 0
          ? q > TURN_PAST || drag.vx < -FLICK_TURN
          : q < TURN_BACK_PAST || drag.vx > FLICK_TURN;
      const same = Math.sign(-drag.vx || direction) === direction;
      if (past && same) {
        this.go(direction);
      } else {
        this.wake();
      }
      return;
    }
    if (this.reduce.matches && Math.abs(dx) > SWIPE_TURN) {
      this.go(direction);
      return;
    }
    if (direction < 0 && motion.page === 0 && dx > SWIPE_CLOSE) {
      this.close();
    }
  }
}

// ------------------------------------------------------------------- React

/** A book that is out of the shelf: what React renders for it. */
export interface FlyerState {
  focus: boolean;
  /** Pages supplied with the book instead of fetched: the door's samples. */
  given?: VolumeLeaves;
  key: string;
  page: number;
  pages: number;
  /** A sample book: its ways out lead to sign-in. */
  sample?: boolean;
  volume: Volume;
}

export interface ShelfMotionOptions {
  /** Pages for a book that has none behind it; makes every book a sample. */
  leavesFor?: (volume: Volume) => VolumeLeaves;
  /** Called when a book is pointed at, so its pages can be fetched ahead. */
  onPoint?: (key: string) => void;
}

export interface ShelfMotionHandle {
  controller: ShelfMotion | null;
  flyers: FlyerState[];
  onLanded: (key: string) => void;
  onPage: (key: string, page: number) => void;
  onPages: (key: string, pages: number) => void;
  open: (volume: Volume, viaKeyboard: boolean) => void;
  /** The volume under the pointer or finger, for its label. */
  pointed: string | null;
}

/**
 * Wires a controller to the bookcase for as long as it is on the page, and
 * keeps the React side of the state: which books are out, and which is
 * pointed at. Nothing here runs on the server.
 */
export function useShelfMotion(
  ref: RefObject<HTMLElement | null>,
  volumes: Volume[],
  enabled: boolean,
  options: ShelfMotionOptions = {}
): ShelfMotionHandle {
  const [controller, setController] = useState<ShelfMotion | null>(null);
  const [pointed, setPointed] = useState<string | null>(null);
  const [flyers, setFlyers] = useState<FlyerState[]>([]);
  const volumesRef = useRef(volumes);
  const flyersRef = useRef(flyers);
  const optionsRef = useRef(options);
  useEffect(() => {
    volumesRef.current = volumes;
    flyersRef.current = flyers;
    optionsRef.current = options;
  });

  // Takes a book out, or brings one back that is on its way home.
  const takeOut = useCallback(
    (motion: ShelfMotion | null, volume: Volume, viaKeyboard: boolean) => {
      const key = volume.periodKey;
      if (flyersRef.current.some((flyer) => flyer.key === key)) {
        motion?.reopen(key, viaKeyboard);
        return;
      }
      const { leavesFor } = optionsRef.current;
      const state: FlyerState = {
        focus: viaKeyboard,
        given: leavesFor?.(volume),
        key,
        page: 0,
        pages: volume.entries,
        sample: leavesFor !== undefined,
        volume,
      };
      flyersRef.current = [...flyersRef.current, state];
      setFlyers(flyersRef.current);
    },
    []
  );
  const open = useCallback(
    (volume: Volume, viaKeyboard: boolean) =>
      takeOut(controller, volume, viaKeyboard),
    [controller, takeOut]
  );

  useEffect(() => {
    const section = ref.current;
    if (!(enabled && section)) {
      return;
    }
    const motion = new ShelfMotion();
    motion.onPoint = (key) => {
      setPointed(key);
      if (key) {
        optionsRef.current.onPoint?.(key);
      }
    };
    motion.onOpen = (key, viaKeyboard) => {
      const volume = volumesRef.current.find((v) => v.periodKey === key);
      if (volume) {
        takeOut(motion, volume, viaKeyboard);
      }
    };
    const detach = motion.attach(section);
    setController(motion);
    return () => {
      detach();
      setController(null);
      setFlyers([]);
      flyersRef.current = [];
    };
  }, [enabled, ref, takeOut]);

  // The rows can change with the width or the order setting; read them again.
  useEffect(() => {
    controller?.syncBooks();
  });

  const onLanded = useCallback((key: string) => {
    flyersRef.current = flyersRef.current.filter((flyer) => flyer.key !== key);
    setFlyers(flyersRef.current);
  }, []);
  const onPage = useCallback((key: string, page: number) => {
    flyersRef.current = flyersRef.current.map((flyer) =>
      flyer.key === key ? { ...flyer, page } : flyer
    );
    setFlyers(flyersRef.current);
  }, []);
  const onPages = useCallback((key: string, pages: number) => {
    flyersRef.current = flyersRef.current.map((flyer) =>
      flyer.key === key ? { ...flyer, pages } : flyer
    );
    setFlyers(flyersRef.current);
  }, []);

  return { controller, flyers, onLanded, onPage, onPages, open, pointed };
}
