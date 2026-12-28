// A picture of the shelf to share: the case, the planks with their years,
// and every book as a block of cloth, nothing stamped on it. No title, no
// word of any page leaves the journal in it. Drawn on a canvas with the
// same geometry and oak as the page, by day or by night.

import {
  hashKey,
  periodSpanLabel,
  plural,
  type ShelfOrder,
  spineHeight,
  spineThickness,
  type Volume,
} from "@repo/mongo/shared";
import {
  BOOK_GAP,
  CASE_PADDING,
  layoutCase,
  type Row,
  rowSpan,
  type Tally,
  UNOPENED_WIDTH,
} from "./shelf-layout";

export type ShareTheme = "light" | "dark";

/** What a canvas has to offer for the picture: the part of the 2D context used. */
export type Painter = Pick<
  CanvasRenderingContext2D,
  | "beginPath"
  | "clip"
  | "createLinearGradient"
  | "fill"
  | "fillRect"
  | "fillStyle"
  | "fillText"
  | "font"
  | "globalAlpha"
  | "lineTo"
  | "lineWidth"
  | "measureText"
  | "moveTo"
  | "rect"
  | "restore"
  | "roundRect"
  | "save"
  | "setLineDash"
  | "shadowBlur"
  | "shadowColor"
  | "shadowOffsetX"
  | "shadowOffsetY"
  | "stroke"
  | "strokeRect"
  | "strokeStyle"
  | "textAlign"
  | "textBaseline"
> & { letterSpacing?: string };

export interface ShareSpec {
  currentPeriodKey: string;
  /** CSS font families, the page's own. */
  fonts: { sans: string; serif: string };
  order: ShelfOrder;
  theme: ShareTheme;
  volumes: Volume[];
}

interface Wood {
  back: string;
  backDeep: string;
  bottom: string;
  carve: string;
  face: string;
  glint: string;
  /** How hard the grain is laid on. */
  grain: number;
  paper: string;
  top: string;
}

/** The same oak as styles.css, by day and by night. */
const WOOD: Record<ShareTheme, Wood> = {
  dark: {
    back: "#3b2818",
    backDeep: "#2a1b10",
    bottom: "#2e1e13",
    carve: "#1a100a",
    face: "#4f3722",
    glint: "rgba(255, 220, 180, 0.16)",
    grain: 0.09,
    paper: "#15120f",
    top: "#6b4d31",
  },
  light: {
    back: "#a2784f",
    backDeep: "#8a6340",
    bottom: "#6a472a",
    carve: "#33200f",
    face: "#96693f",
    glint: "rgba(255, 236, 205, 0.34)",
    grain: 0.06,
    paper: "#f4efe4",
    top: "#b98d60",
  },
};

export const PRODUCT_MARK = "Life on a Shelf";

// Geometry, the page's own (see the shelf section of styles.css).
export const IMAGE_WIDTH = 1200;
const MARGIN = 36;
const UPRIGHT = 16;
const PLANK = 38;
const BOARD = 132;
const BOOKS_TOP = 26;
const BOOKS_INSET = 14;
const BOOKS_MIN_HEIGHT = 120;
const PAGES_STRIP = 4;
const BAND_FROM_HEAD = 14;
const BAND_FROM_FOOT = 10;
const SPINE_RADIUS = 3;
const SPINE_BACK_RADIUS = 5;
/** Books thicker than this get a rounded back, the way heavy bindings do. */
const ROUND_BACK_FROM = 56;
const ROUND_BACK_TO = 96;
/** A volume this many years old is as faded as it is going to get. */
const YEARS_TO_FADE = 6;
const FADE_MAX = 0.22;
const YEAR_FONT = 21;
const SPAN_FONT = 15;
const TALLY_FONT = 13;
const MARK_FONT = 17;
const GRAIN_LINES_PER_100PX = 9;

interface PlannedRow {
  /** Height of the books area, plank not included. */
  booksHeight: number;
  label: string;
  row: Row;
  span: string | null;
  tally: Tally | undefined;
  /** Top of the books area. */
  y: number;
}

export interface ImagePlan {
  height: number;
  rows: PlannedRow[];
  width: number;
}

function spineHeightOf(row: Row, currentPeriodKey: string): number {
  const heights = row.volumes.map((v) => spineHeight(v.periodKey));
  if (row.unopened) {
    heights.push(spineHeight(currentPeriodKey));
  }
  return Math.max(0, ...heights);
}

/** Where everything goes, before a single thing is drawn. */
export function planShelfImage(spec: ShareSpec): ImagePlan {
  const width = IMAGE_WIDTH;
  const inner = width - MARGIN * 2;
  const layout = layoutCase(
    spec.volumes,
    spec.currentPeriodKey,
    inner - CASE_PADDING,
    1,
    spec.order
  );
  let y = MARGIN + PLANK;
  const rows: PlannedRow[] = layout.rows.map((row) => {
    const [first, last] = rowSpan(row, spec.currentPeriodKey);
    const split = (layout.plankCount.get(row.tier) ?? 1) > 1;
    const closes = layout.lastRowOfTier.get(row.tier) === row.key;
    const booksHeight = Math.max(
      BOOKS_MIN_HEIGHT,
      BOOKS_TOP + spineHeightOf(row, spec.currentPeriodKey)
    );
    const planned: PlannedRow = {
      booksHeight,
      label: row.tier === "years" ? periodSpanLabel(first, last) : row.tier,
      row,
      span: split && row.tier !== "years" ? periodSpanLabel(first, last) : null,
      tally: closes ? layout.tallies.get(row.tier) : undefined,
      y,
    };
    y += booksHeight + PLANK;
    return planned;
  });
  return { height: y + MARGIN, rows, width };
}

// ----------------------------------------------------------------- paint

/** A small, stable pseudo-random stream, so the grain is the same every time. */
function seeded(seed: string): () => number {
  let state = hashKey(seed);
  const MODULUS = 4_294_967_296;
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % MODULUS;
    return state / MODULUS;
  };
}

interface Box {
  h: number;
  w: number;
  x: number;
  y: number;
}

function grain(
  ctx: Painter,
  box: Box,
  along: "x" | "y",
  alpha: number,
  seed: string
) {
  const next = seeded(seed);
  const length = along === "x" ? box.h : box.w;
  const lines = Math.round((length / 100) * GRAIN_LINES_PER_100PX) + 3;
  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.w, box.h);
  ctx.clip();
  ctx.lineWidth = 1;
  for (let i = 0; i < lines; i += 1) {
    const at = next() * length;
    const light = next() > 0.5;
    ctx.strokeStyle = light
      ? `rgba(255, 240, 215, ${(alpha * next()).toFixed(3)})`
      : `rgba(0, 0, 0, ${(alpha * 1.4 * next()).toFixed(3)})`;
    ctx.beginPath();
    if (along === "x") {
      ctx.moveTo(box.x, box.y + at);
      ctx.lineTo(box.x + box.w, box.y + at);
    } else {
      ctx.moveTo(box.x + at, box.y);
      ctx.lineTo(box.x + at, box.y + box.h);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function plank(ctx: Painter, wood: Wood, box: Box, seed: string) {
  const g = ctx.createLinearGradient(0, box.y, 0, box.y + box.h);
  g.addColorStop(0, wood.top);
  g.addColorStop(3 / box.h, wood.top);
  g.addColorStop(4 / box.h, wood.face);
  g.addColorStop(0.78, wood.face);
  g.addColorStop(1, wood.bottom);
  ctx.save();
  ctx.shadowColor = "rgba(40, 26, 12, 0.55)";
  ctx.shadowBlur = 16;
  ctx.shadowOffsetY = 10;
  ctx.fillStyle = g;
  ctx.fillRect(box.x, box.y, box.w, box.h);
  ctx.restore();
  ctx.fillStyle = wood.glint;
  ctx.fillRect(box.x, box.y, box.w, 1);
  ctx.fillStyle = "rgba(0, 0, 0, 0.28)";
  ctx.fillRect(box.x, box.y + box.h - 1, box.w, 1);
  grain(ctx, box, "x", wood.grain, seed);
}

function upright(ctx: Painter, wood: Wood, box: Box, seed: string) {
  const g = ctx.createLinearGradient(box.x, 0, box.x + box.w, 0);
  g.addColorStop(0, wood.top);
  g.addColorStop(0.45, wood.face);
  g.addColorStop(1, wood.bottom);
  ctx.save();
  ctx.shadowColor = "rgba(50, 32, 14, 0.5)";
  ctx.shadowBlur = 20;
  ctx.shadowOffsetY = 14;
  ctx.fillStyle = g;
  ctx.fillRect(box.x, box.y, box.w, box.h);
  ctx.restore();
  ctx.fillStyle = wood.glint;
  ctx.fillRect(box.x, box.y, box.w, 1);
  grain(ctx, box, "y", wood.grain, seed);
}

function backPanel(ctx: Painter, wood: Wood, box: Box) {
  const g = ctx.createLinearGradient(box.x, 0, box.x + box.w, 0);
  g.addColorStop(0, wood.backDeep);
  g.addColorStop(0.12, wood.back);
  g.addColorStop(0.88, wood.back);
  g.addColorStop(1, wood.backDeep);
  ctx.fillStyle = g;
  ctx.fillRect(box.x, box.y, box.w, box.h);
  grain(ctx, box, "y", wood.grain * 0.8, "back");
  // Boards on end: a seam every so often.
  for (let x = box.x + BOARD; x < box.x + box.w; x += BOARD) {
    ctx.fillStyle = "rgba(0, 0, 0, 0.16)";
    ctx.fillRect(x - 2, box.y, 1, box.h);
    ctx.fillStyle = "rgba(255, 240, 215, 0.1)";
    ctx.fillRect(x - 1, box.y, 1, box.h);
  }
}

/** The shadow a plank throws on the wall and the books beneath it. */
function shade(ctx: Painter, box: Box) {
  const g = ctx.createLinearGradient(0, box.y, 0, box.y + box.h);
  g.addColorStop(0, "rgba(30, 18, 8, 0.42)");
  g.addColorStop(1, "rgba(30, 18, 8, 0)");
  ctx.fillStyle = g;
  ctx.fillRect(box.x, box.y, box.w, box.h);
}

function roundedPath(ctx: Painter, box: Box, radii: number[]) {
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(box.x, box.y, box.w, box.h, radii);
  } else {
    ctx.rect(box.x, box.y, box.w, box.h);
  }
}

/** A book on its plank: cloth, the round of the back, the head of the pages, two tooled rules. */
function spine(ctx: Painter, volume: Volume, box: Box, currentYear: number) {
  const year = Number(volume.periodKey.slice(0, 4));
  const age = Math.min(1, Math.max(0, (currentYear - year) / YEARS_TO_FADE));
  const round = Math.min(
    1,
    Math.max(0, (box.w - ROUND_BACK_FROM) / (ROUND_BACK_TO - ROUND_BACK_FROM))
  );
  const radii = [
    SPINE_RADIUS,
    SPINE_BACK_RADIUS,
    SPINE_BACK_RADIUS,
    SPINE_RADIUS,
  ];
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.45)";
  ctx.shadowBlur = 10;
  ctx.shadowOffsetX = 2;
  ctx.shadowOffsetY = 6;
  ctx.fillStyle = volume.color;
  roundedPath(ctx, box, radii);
  ctx.fill();
  ctx.restore();

  const g = ctx.createLinearGradient(box.x, 0, box.x + box.w, 0);
  g.addColorStop(0, `rgba(255, 255, 255, ${(0.16 + round * 0.1).toFixed(3)})`);
  g.addColorStop(0.22, "rgba(255, 255, 255, 0.03)");
  g.addColorStop(0.6, "rgba(0, 0, 0, 0)");
  g.addColorStop(1, `rgba(0, 0, 0, ${(0.14 + round * 0.12).toFixed(3)})`);
  ctx.fillStyle = g;
  roundedPath(ctx, box, radii);
  ctx.fill();
  if (age > 0) {
    // Older cloth has lost a little of its colour to the light.
    ctx.fillStyle = `rgba(150, 140, 125, ${(age * FADE_MAX).toFixed(3)})`;
    roundedPath(ctx, box, radii);
    ctx.fill();
  }
  ctx.strokeStyle = "rgba(0, 0, 0, 0.12)";
  ctx.lineWidth = 1;
  roundedPath(
    ctx,
    { ...box, h: box.h - 1, w: box.w - 1, x: box.x + 0.5, y: box.y + 0.5 },
    radii
  );
  ctx.stroke();
  ctx.fillStyle = "rgba(255, 255, 255, 0.12)";
  ctx.fillRect(box.x + SPINE_RADIUS, box.y, box.w - SPINE_RADIUS * 2, 1);

  // The head of the text block, seen from a little above the shelf.
  ctx.fillStyle = "#efe6d0";
  ctx.fillRect(box.x + 1, box.y - PAGES_STRIP, box.w - 2, PAGES_STRIP);
  ctx.fillStyle = "#d9ccae";
  for (let x = box.x + 2; x < box.x + box.w - 1; x += 2) {
    ctx.fillRect(x, box.y - PAGES_STRIP, 1, PAGES_STRIP);
  }
  ctx.fillStyle = "rgba(0, 0, 0, 0.18)";
  ctx.fillRect(box.x + 1, box.y - 1, box.w - 2, 1);

  // One rule at the head and one at the tail, tooled into the cloth.
  for (const y of [
    box.y + BAND_FROM_HEAD,
    box.y + box.h - BAND_FROM_FOOT - 2,
  ]) {
    ctx.fillStyle = "rgba(0, 0, 0, 0.2)";
    ctx.fillRect(box.x, y, box.w, 2);
    ctx.fillStyle = "rgba(255, 255, 255, 0.14)";
    ctx.fillRect(box.x, y + 2, box.w, 1);
  }
}

/** The volume being lived in, before a word of it exists: chalk on the back boards. */
function unopenedSpine(ctx: Painter, box: Box) {
  ctx.save();
  ctx.fillStyle = "rgba(255, 241, 222, 0.06)";
  roundedPath(ctx, box, [SPINE_RADIUS]);
  ctx.fill();
  ctx.setLineDash([5, 4]);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = "rgba(255, 241, 222, 0.5)";
  roundedPath(ctx, box, [SPINE_RADIUS]);
  ctx.stroke();
  ctx.restore();
}

/** Engraved: the letter is the groove, darker than the board, with a glint under it. */
function carve(
  ctx: Painter,
  wood: Wood,
  text: string,
  x: number,
  y: number,
  align: CanvasTextAlign,
  font: string,
  spacing: string
) {
  ctx.save();
  ctx.font = font;
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  if ("letterSpacing" in ctx) {
    ctx.letterSpacing = spacing;
  }
  const upper = text.toUpperCase();
  ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
  ctx.fillText(upper, x, y - 1);
  ctx.fillStyle = wood.glint;
  ctx.fillText(upper, x, y + 1);
  ctx.fillStyle = wood.carve;
  ctx.fillText(upper, x, y);
  const { width } = ctx.measureText(upper);
  ctx.restore();
  return width;
}

/**
 * Draws the whole picture at the plan's logical size. The caller sizes the
 * canvas (and scales the context for a sharper export) before this runs.
 */
export function paintShelfImage(
  ctx: Painter,
  plan: ImagePlan,
  spec: ShareSpec
): void {
  const wood = WOOD[spec.theme];
  const currentYear = Number(spec.currentPeriodKey.slice(0, 4));
  const serif = (size: number, weight = 600) =>
    `${weight} ${size}px ${spec.fonts.serif}`;

  ctx.fillStyle = wood.paper;
  ctx.fillRect(0, 0, plan.width, plan.height);

  const caseBox: Box = {
    h: plan.height - MARGIN * 2,
    w: plan.width - MARGIN * 2,
    x: MARGIN,
    y: MARGIN,
  };
  const wall: Box = {
    h: caseBox.h,
    w: caseBox.w - UPRIGHT * 2,
    x: caseBox.x + UPRIGHT,
    y: caseBox.y,
  };
  backPanel(ctx, wood, wall);

  // The top board closes the case and carries the maker's mark.
  const top: Box = { h: PLANK, w: wall.w, x: wall.x, y: caseBox.y };
  plank(ctx, wood, top, "top");
  carve(
    ctx,
    wood,
    PRODUCT_MARK,
    top.x + top.w - BOOKS_INSET - 2,
    top.y + top.h / 2 + 1,
    "right",
    serif(MARK_FONT),
    "0.22em"
  );
  shade(ctx, { h: 22, w: wall.w, x: wall.x, y: top.y + top.h });

  for (const [index, planned] of plan.rows.entries()) {
    const { row } = planned;
    const floor = planned.y + planned.booksHeight;
    let x = wall.x + BOOKS_INSET;
    for (const volume of row.volumes) {
      const w = spineThickness(volume.entries);
      const h = spineHeight(volume.periodKey);
      spine(ctx, volume, { h, w, x, y: floor - h }, currentYear);
      x += w + BOOK_GAP;
    }
    if (row.unopened) {
      const h = spineHeight(spec.currentPeriodKey);
      unopenedSpine(ctx, { h, w: UNOPENED_WIDTH, x, y: floor - h });
    }
    const board: Box = { h: PLANK, w: wall.w, x: wall.x, y: floor };
    plank(ctx, wood, board, `plank-${index}`);
    const mid = board.y + board.h / 2 + 2;
    let cursor = board.x + BOOKS_INSET + 2;
    cursor += carve(
      ctx,
      wood,
      planned.label,
      cursor,
      mid,
      "left",
      serif(YEAR_FONT),
      "0.2em"
    );
    if (planned.span) {
      cursor += 18;
      ctx.fillStyle = "rgba(0, 0, 0, 0.22)";
      ctx.fillRect(cursor, board.y + 9, 1, board.h - 18);
      ctx.fillStyle = wood.glint;
      ctx.fillRect(cursor - 1, board.y + 9, 1, board.h - 18);
      cursor += 18;
      ctx.save();
      ctx.globalAlpha = 0.85;
      carve(
        ctx,
        wood,
        planned.span,
        cursor,
        mid,
        "left",
        serif(SPAN_FONT),
        "0.14em"
      );
      ctx.restore();
    }
    if (planned.tally) {
      ctx.save();
      ctx.globalAlpha = 0.8;
      carve(
        ctx,
        wood,
        `${plural(planned.tally.volumes, "volume")} · ${plural(planned.tally.days, "day")}`,
        board.x + board.w - BOOKS_INSET - 2,
        mid,
        "right",
        serif(TALLY_FONT),
        "0.14em"
      );
      ctx.restore();
    }
    shade(ctx, { h: 18, w: wall.w, x: wall.x, y: board.y + board.h });
  }

  upright(
    ctx,
    wood,
    { h: caseBox.h, w: UPRIGHT, x: caseBox.x, y: caseBox.y },
    "left"
  );
  upright(
    ctx,
    wood,
    {
      h: caseBox.h,
      w: UPRIGHT,
      x: caseBox.x + caseBox.w - UPRIGHT,
      y: caseBox.y,
    },
    "right"
  );
}

/** Lays the picture out and paints it on a canvas at `scale` device pixels per logical pixel. */
export function renderShelfImage(
  canvas: HTMLCanvasElement,
  spec: ShareSpec,
  scale: number
): ImagePlan {
  const plan = planShelfImage(spec);
  canvas.width = Math.round(plan.width * scale);
  canvas.height = Math.round(plan.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("This browser cannot draw the picture.");
  }
  ctx.save();
  ctx.scale(scale, scale);
  paintShelfImage(ctx, plan, spec);
  ctx.restore();
  return plan;
}
