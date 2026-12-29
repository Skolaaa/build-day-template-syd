import type {
  BookPlace,
  Box,
  ShelfPositions,
  TravelPlan,
} from "#/lib/shelf-travel";

/**
 * Plays a travel plan on the bookcase: planks slide, books slide with
 * them and on their own, and books new to the shelf settle in. The
 * animations add to whatever the shelf is doing already (a tipped book
 * stays tipped while it travels), and carry an id so a new plan can
 * cancel one still playing.
 */

const TRAVEL_ID = "shelf-travel";
const TRAVEL_MS = 560;
const TRAVEL_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const ARRIVE_MS = 480;
const ARRIVE_STAGGER_MS = 16;
const ARRIVE_STAGGER_MAX_MS = 420;
const FADE_MS = 320;

function bookKey(spine: HTMLElement): string {
  return spine.dataset.key ?? "unopened";
}

function corner(el: Element): Box {
  const rect = el.getBoundingClientRect();
  return { x: rect.left, y: rect.top };
}

/** Where every plank and book stands right now, as drawn. */
export function collectPositions(section: HTMLElement): ShelfPositions {
  const tiers = new Map<string, Box>();
  const books = new Map<string, BookPlace>();
  for (const tierEl of section.querySelectorAll<HTMLElement>("[data-tier]")) {
    const tier = tierEl.dataset.tier ?? "";
    tiers.set(tier, corner(tierEl));
    for (const spine of tierEl.querySelectorAll<HTMLElement>(".spine")) {
      books.set(bookKey(spine), { box: corner(spine), tier });
    }
  }
  return { books, tiers };
}

/** Stops a plan still playing, so the next one starts from where things are. */
export function cancelTravel(section: HTMLElement): void {
  for (const animation of section.getAnimations({ subtree: true })) {
    if (animation.id === TRAVEL_ID) {
      animation.cancel();
    }
  }
}

function slide(el: HTMLElement, dx: number, dy: number): void {
  el.animate(
    [
      { transform: `translate(${dx}px, ${dy}px)` },
      { transform: "translate(0px, 0px)" },
    ],
    {
      composite: "add",
      duration: TRAVEL_MS,
      easing: TRAVEL_EASE,
      id: TRAVEL_ID,
    }
  );
}

function settle(el: HTMLElement, delay: number): void {
  el.animate(
    [
      { opacity: 0, transform: "translateY(14px)" },
      { opacity: 1, transform: "translateY(0px)" },
    ],
    {
      delay,
      duration: ARRIVE_MS,
      easing: TRAVEL_EASE,
      fill: "backwards",
      id: TRAVEL_ID,
    }
  );
}

function fadeIn(el: HTMLElement): void {
  el.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration: FADE_MS,
    easing: "ease-out",
    id: TRAVEL_ID,
  });
}

export function playTravel(section: HTMLElement, plan: TravelPlan): void {
  const tiers = new Map<string, HTMLElement>();
  const books = new Map<string, HTMLElement>();
  for (const tierEl of section.querySelectorAll<HTMLElement>("[data-tier]")) {
    tiers.set(tierEl.dataset.tier ?? "", tierEl);
    for (const spine of tierEl.querySelectorAll<HTMLElement>(".spine")) {
      books.set(bookKey(spine), spine);
    }
  }
  for (const move of plan.tiers) {
    const el = tiers.get(move.key);
    if (el) {
      slide(el, move.dx, move.dy);
    }
  }
  for (const key of plan.newTiers) {
    const el = tiers.get(key);
    if (el) {
      fadeIn(el);
    }
  }
  for (const move of plan.books) {
    const el = books.get(move.key);
    if (el) {
      slide(el, move.dx, move.dy);
    }
  }
  for (const [index, key] of plan.arrivals.entries()) {
    const el = books.get(key);
    if (el) {
      settle(el, Math.min(index * ARRIVE_STAGGER_MS, ARRIVE_STAGGER_MAX_MS));
    }
  }
}
