import type { CSSProperties } from "react";

/**
 * How one page gives way to the next. The browser's view transitions do the
 * drawing; this decides the direction of travel, and names the things that
 * carry over from one page to the next so they move rather than swap.
 */

export type NavDirection = "deeper" | "back" | "across";

/**
 * The shelf and the pages beside it (the atlas, on this day, settings) are
 * the top; a volume, or writing a page, is one step in; a day is two.
 */
export function depthOf(pathname: string): number {
  if (pathname.startsWith("/entry/")) {
    return 2;
  }
  if (pathname.startsWith("/volume/") || pathname === "/write") {
    return 1;
  }
  return 0;
}

const DATE_IN_PATH = /^\/entry\/(\d{4}-\d{2}-\d{2})$/;

function dateIn(pathname: string): string | null {
  return DATE_IN_PATH.exec(pathname)?.[1] ?? null;
}

/**
 * Which way the new page comes in. Going into a volume or a day reads
 * forward, so the page arrives from the right; the browser's back button,
 * and a crumb that climbs out, bring it from the left. Between two days,
 * the later one is further on. Anything else is a sideways step and only
 * rises a little.
 */
export function directionOf(
  from: string,
  to: string,
  backwards = false
): NavDirection {
  if (backwards) {
    return "back";
  }
  const fromDate = dateIn(from);
  const toDate = dateIn(to);
  if (fromDate && toDate && fromDate !== toDate) {
    return toDate > fromDate ? "deeper" : "back";
  }
  const climb = depthOf(to) - depthOf(from);
  if (climb > 0) {
    return "deeper";
  }
  if (climb < 0) {
    return "back";
  }
  return "across";
}

/** A name valid in `view-transition-name`: period keys and dates already are. */
export function volumeName(periodKey: string): string {
  return `vol-${periodKey}`;
}

export function dayName(date: string): string {
  return `day-${date}`;
}

export interface Carried {
  "data-vt-name": "";
  style: CSSProperties;
}

export interface CarriedOnStage {
  "data-vt-stage": "";
  style: CSSProperties;
}

/** Props that let an element on a page carry over to the next under this name. */
export function carry(name: string): Carried {
  return { "data-vt-name": "", style: { "--vt": name } as CSSProperties };
}

/**
 * The same, for a part of the open book. Those keep their names while the
 * book is open; the page behind it gives its names up, so a day on both
 * is named only once.
 */
export function carryOnStage(name: string): CarriedOnStage {
  return { "data-vt-stage": "", style: { "--vt": name } as CSSProperties };
}

/**
 * The volume whose page the reader was last on. Back on the shelf, that
 * one book carries the name, so the volume's title can fold back into its
 * spine without the whole shelf being named at once.
 */
export const lastVolume = { key: null as string | null };

/** Whether the reader has asked for less movement. */
export function motionAllowed(): boolean {
  return (
    typeof window !== "undefined" &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}
