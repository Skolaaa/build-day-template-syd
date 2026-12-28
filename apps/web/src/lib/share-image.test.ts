import { describe, expect, test } from "bun:test";
import type { Volume } from "@repo/mongo/shared";
import {
  type Painter,
  PRODUCT_MARK,
  paintShelfImage,
  planShelfImage,
  type ShareSpec,
} from "./share-image";
import { layoutCase } from "./shelf-layout";

function volume(periodKey: string, entries: number, title: string): Volume {
  return {
    color: "#3f5b52",
    daysWritten: entries,
    entries,
    firstEntry: null,
    granularity: "month",
    lastEntry: null,
    mediaCount: 0,
    named: true,
    periodKey,
    subtitle: "a line under the title",
    title,
    words: entries * 120,
  };
}

const VOLUMES = [
  volume("2024-03", 12, "Spring, barely"),
  volume("2024-04", 30, "The garden"),
  volume("2025-01", 3, "New leaf"),
];

/** Records what is drawn instead of drawing it. */
function recorder() {
  const texts: string[] = [];
  const fills: string[] = [];
  const ctx = {
    beginPath: () => undefined,
    clip: () => undefined,
    createLinearGradient: () => ({ addColorStop: () => undefined }),
    fill: () => undefined,
    fillRect: () => undefined,
    fillStyle: "",
    fillText(text: string) {
      texts.push(text);
    },
    font: "",
    globalAlpha: 1,
    letterSpacing: "0px",
    lineTo: () => undefined,
    lineWidth: 1,
    measureText: (text: string) => ({ width: text.length * 10 }),
    moveTo: () => undefined,
    rect: () => undefined,
    restore: () => undefined,
    roundRect: () => undefined,
    save: () => undefined,
    setLineDash: () => undefined,
    shadowBlur: 0,
    shadowColor: "",
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    stroke: () => undefined,
    strokeRect: () => undefined,
    strokeStyle: "",
    textAlign: "left",
    textBaseline: "alphabetic",
  };
  const painter = new Proxy(ctx, {
    set(target, key, value) {
      if (key === "fillStyle" && typeof value === "string") {
        fills.push(value);
      }
      return Reflect.set(target, key, value);
    },
  }) as unknown as Painter;
  return { fills, painter, texts };
}

function spec(theme: ShareSpec["theme"]): ShareSpec {
  return {
    currentPeriodKey: "2025-02",
    fonts: { sans: "sans-serif", serif: "serif" },
    order: "newest",
    theme,
    volumes: VOLUMES,
  };
}

describe("the share image", () => {
  test("stacks a plank per year with the newest on top and sizes the canvas to fit", () => {
    const plan = planShelfImage(spec("light"));
    expect(plan.rows.map((r) => r.label)).toEqual(["2025", "2024"]);
    expect(plan.rows[0]?.row.unopened).toBe(true);
    expect(plan.width).toBe(1200);
    const lastRow = plan.rows.at(-1);
    expect(lastRow).toBeDefined();
    if (lastRow) {
      expect(plan.height).toBe(lastRow.y + lastRow.booksHeight + 38 + 36);
    }
    expect(planShelfImage(spec("light"))).toEqual(plan);
  });

  test("draws no word of any page: only the mark, the years and the tallies", () => {
    for (const theme of ["light", "dark"] as const) {
      const { painter, texts } = recorder();
      paintShelfImage(painter, planShelfImage(spec(theme)), spec(theme));
      const drawn = new Set(texts);
      for (const v of VOLUMES) {
        expect([...drawn].some((t) => t.includes(v.title.toUpperCase()))).toBe(
          false
        );
        expect(
          [...drawn].some((t) => t.includes(v.subtitle?.toUpperCase() ?? "?"))
        ).toBe(false);
      }
      expect(drawn.has(PRODUCT_MARK.toUpperCase())).toBe(true);
      expect(drawn.has("2024")).toBe(true);
      expect(drawn.has("2025")).toBe(true);
      expect(drawn.has("2 VOLUMES · 42 DAYS")).toBe(true);
    }
  });

  test("night and day are different oak on different paper", () => {
    const day = recorder();
    paintShelfImage(day.painter, planShelfImage(spec("light")), spec("light"));
    const night = recorder();
    paintShelfImage(night.painter, planShelfImage(spec("dark")), spec("dark"));
    expect(day.fills[0]).toBe("#f4efe4");
    expect(night.fills[0]).toBe("#15120f");
    expect(day.fills.includes("#33200f")).toBe(true);
    expect(night.fills.includes("#1a100a")).toBe(true);
  });

  test("the page and the picture pack the same books the same way", () => {
    const wide = layoutCase(VOLUMES, "2025-02", 1200 - 72 - 56, 1, "newest");
    expect(wide.rows.map((r) => r.volumes.length)).toEqual([1, 2]);
    const narrow = layoutCase(VOLUMES, "2025-02", 100, 1, "oldest");
    expect(narrow.rows.map((r) => r.tier)).toEqual(["2024", "2024", "2025"]);
    expect(narrow.plankCount.get("2024")).toBe(2);
  });
});
