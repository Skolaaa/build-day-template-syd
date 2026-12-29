/**
 * When the shelf is laid out again (turned over, divided by a different
 * period, or wrapped to a new width) the books travel from where they were
 * to where they are now instead of appearing there. The plan is worked out
 * from the two layouts; the bookcase plays it.
 */

export interface Box {
  x: number;
  y: number;
}

export interface BookPlace {
  box: Box;
  /** The plank's key: a book on a plank that moved travels with it. */
  tier: string;
}

export interface ShelfPositions {
  books: Map<string, BookPlace>;
  tiers: Map<string, Box>;
}

export interface Move {
  dx: number;
  dy: number;
  key: string;
}

export interface TravelPlan {
  /** Books with no place in the old layout: they settle in where they are. */
  arrivals: string[];
  books: Move[];
  /** Planks with no place in the old layout. */
  newTiers: string[];
  tiers: Move[];
}

/** Below this the eye cannot tell, so nothing is played. */
const STILL = 0.5;

function still(dx: number, dy: number): boolean {
  return Math.abs(dx) < STILL && Math.abs(dy) < STILL;
}

/**
 * Each plank's move is where it was minus where it is. A book's own move is
 * the same, less the move of the plank it now stands on, since that plank
 * carries it the rest of the way.
 */
export function planTravel(
  before: ShelfPositions,
  after: ShelfPositions
): TravelPlan {
  const tierMoves = new Map<string, Move>();
  const tiers: Move[] = [];
  const newTiers: string[] = [];
  for (const [key, box] of after.tiers) {
    const was = before.tiers.get(key);
    if (!was) {
      newTiers.push(key);
      continue;
    }
    const move = { dx: was.x - box.x, dy: was.y - box.y, key };
    tierMoves.set(key, move);
    if (!still(move.dx, move.dy)) {
      tiers.push(move);
    }
  }
  const books: Move[] = [];
  const arrivals: string[] = [];
  for (const [key, place] of after.books) {
    const was = before.books.get(key);
    if (!was) {
      arrivals.push(key);
      continue;
    }
    const carried = tierMoves.get(place.tier) ?? { dx: 0, dy: 0 };
    const dx = was.box.x - place.box.x - carried.dx;
    const dy = was.box.y - place.box.y - carried.dy;
    if (!still(dx, dy)) {
      books.push({ dx, dy, key });
    }
  }
  return { arrivals, books, newTiers, tiers };
}
