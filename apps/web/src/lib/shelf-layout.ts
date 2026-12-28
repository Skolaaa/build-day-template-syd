// How the bookcase is packed: one shelf per year, the books in order, a new
// plank whenever a year outgrows the width. Pure, so the shelf on the page
// and the picture of it for sharing lay the same books out the same way.

import {
  granularityOf,
  type ShelfOrder,
  spineThickness,
  type Volume,
} from "@repo/mongo/shared";

/** What the shelf is laid out for before it has been measured: the page width. */
export const DEFAULT_WIDTH = 1040;
export const BOOK_GAP = 4;
/** The uprights and the books' inset from them, both sides together. */
export const CASE_PADDING = 56;
/** An unopened spine is fixed-width (see .spine-unopened). */
export const UNOPENED_WIDTH = 44;

export interface Row {
  key: string;
  /** The year this plank belongs to; one word for all of them for year volumes. */
  tier: string;
  /** The current, unwritten volume goes at the end of this row. */
  unopened: boolean;
  volumes: Volume[];
}

export interface Tally {
  /** Days with a page in them: the count cut into the plank. */
  days: number;
  volumes: number;
}

/**
 * Which shelf a volume belongs on. Weeks and months stack by year; year
 * volumes are one book each, so they share a run of planks.
 */
export function tierOf(periodKey: string): string {
  return granularityOf(periodKey) === "year" ? "years" : periodKey.slice(0, 4);
}

/** A book on a plank, or the space where the current, unwritten one stands. */
export type Item = Volume | "unopened";

export function itemWidth(item: Item, scale: number): number {
  const width =
    item === "unopened" ? UNOPENED_WIDTH : spineThickness(item.entries);
  return width * scale + BOOK_GAP;
}

/**
 * One shelf per year, the books in order, and a new plank whenever a year
 * outgrows the width. Thick books take more room. The current volume, if
 * nothing has been written in it yet, stands at the end of its year. A
 * year that needs more than one plank fills from the end the reader is
 * looking at, so the odd plank is the far one, not the first thing seen.
 */
export function packRows(
  volumes: Volume[],
  currentPeriodKey: string,
  unopened: boolean,
  budget: number,
  scale: number,
  order: ShelfOrder
): Row[] {
  const tiers = new Map<string, Item[]>();
  for (const volume of volumes) {
    const tier = tierOf(volume.periodKey);
    tiers.set(tier, [...(tiers.get(tier) ?? []), volume]);
  }
  if (unopened) {
    const tier = tierOf(currentPeriodKey);
    tiers.set(tier, [...(tiers.get(tier) ?? []), "unopened"]);
  }
  const rows: Row[] = [];
  for (const [tier, items] of tiers) {
    rows.push(...packTier(tier, items, budget, scale, order === "newest"));
  }
  return rows;
}

function packTier(
  tier: string,
  items: Item[],
  budget: number,
  scale: number,
  fromEnd: boolean
): Row[] {
  const planks: Item[][] = [];
  let plank: Item[] = [];
  let used = 0;
  for (const item of fromEnd ? items.toReversed() : items) {
    const width = itemWidth(item, scale);
    if (plank.length > 0 && used + width > budget) {
      planks.push(plank);
      plank = [];
      used = 0;
    }
    plank.push(item);
    used += width;
  }
  planks.push(plank);
  const ordered = fromEnd
    ? planks.toReversed().map((p) => p.toReversed())
    : planks;
  return ordered.map((plankItems) => {
    const volumes = plankItems.filter((item) => item !== "unopened");
    const hasUnopened = plankItems.length !== volumes.length;
    const [first] = volumes;
    return {
      key: first ? first.periodKey : `${tier}-unopened`,
      tier,
      unopened: hasUnopened,
      volumes,
    };
  });
}

export function tallyTiers(volumes: Volume[]): Map<string, Tally> {
  const tiers = new Map<string, Tally>();
  for (const volume of volumes) {
    const tier = tierOf(volume.periodKey);
    const tally = tiers.get(tier) ?? { days: 0, volumes: 0 };
    tally.days += volume.daysWritten;
    tally.volumes += 1;
    tiers.set(tier, tally);
  }
  return tiers;
}

/** The first and last period standing on a plank, the unopened one included. */
export function rowSpan(row: Row, currentPeriodKey: string): [string, string] {
  const first = row.volumes[0]?.periodKey ?? currentPeriodKey;
  const last = row.unopened
    ? currentPeriodKey
    : (row.volumes.at(-1)?.periodKey ?? first);
  return [first, last];
}

/** The planks of a case, top to bottom, the way the reader has it turned. */
export interface CaseLayout {
  /** The last plank of each tier: the one that carries the tally. */
  lastRowOfTier: Map<string, string>;
  /** How many planks each tier takes, so a split year can say so. */
  plankCount: Map<string, number>;
  rows: Row[];
  tallies: Map<string, Tally>;
}

export function layoutCase(
  volumes: Volume[],
  currentPeriodKey: string,
  budget: number,
  scale: number,
  order: ShelfOrder
): CaseLayout {
  const unopened = !volumes.some((v) => v.periodKey === currentPeriodKey);
  const packed = packRows(
    volumes,
    currentPeriodKey,
    unopened,
    budget,
    scale,
    order
  );
  // Books read left to right in time on every plank; the order setting only
  // decides which end of the case the present is at.
  const rows = order === "newest" ? packed.toReversed() : packed;
  const plankCount = new Map<string, number>();
  const lastRowOfTier = new Map<string, string>();
  for (const row of packed) {
    plankCount.set(row.tier, (plankCount.get(row.tier) ?? 0) + 1);
    lastRowOfTier.set(row.tier, row.key);
  }
  return { lastRowOfTier, plankCount, rows, tallies: tallyTiers(volumes) };
}
