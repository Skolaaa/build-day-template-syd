import { describe, expect, test } from "bun:test";
import type { CSSProperties } from "react";
import {
  carry,
  carryOnStage,
  dayName,
  depthOf,
  directionOf,
  volumeName,
} from "./page-motion";

describe("page motion", () => {
  test("the shelf and its neighbours are the top, a volume one step in, a day two", () => {
    expect(depthOf("/")).toBe(0);
    expect(depthOf("/settings")).toBe(0);
    expect(depthOf("/atlas")).toBe(0);
    expect(depthOf("/volume/2025-01")).toBe(1);
    expect(depthOf("/write")).toBe(1);
    expect(depthOf("/entry/2025-01-04")).toBe(2);
  });

  test("going in reads forward and climbing out reads back", () => {
    expect(directionOf("/", "/volume/2025-01")).toBe("deeper");
    expect(directionOf("/volume/2025-01", "/entry/2025-01-04")).toBe("deeper");
    expect(directionOf("/entry/2025-01-04", "/volume/2025-01")).toBe("back");
    expect(directionOf("/entry/2025-01-04", "/")).toBe("back");
  });

  test("between two days the later one is further on", () => {
    expect(directionOf("/entry/2025-01-04", "/entry/2025-01-05")).toBe(
      "deeper"
    );
    expect(directionOf("/entry/2025-01-05", "/entry/2025-01-04")).toBe("back");
  });

  test("the browser's back button goes back whatever the pages", () => {
    expect(directionOf("/", "/volume/2025-01", true)).toBe("back");
    expect(directionOf("/entry/2025-01-04", "/entry/2025-01-05", true)).toBe(
      "back"
    );
  });

  test("a step between pages at the same level is sideways", () => {
    expect(directionOf("/atlas", "/on-this-day")).toBe("across");
    expect(directionOf("/", "/atlas")).toBe("across");
    expect(directionOf("/settings", "/settings")).toBe("across");
    expect(directionOf("/settings", "/volume/2025-01")).toBe("deeper");
  });

  test("names are plain idents, carried as a custom property", () => {
    expect(volumeName("2025-W03")).toBe("vol-2025-W03");
    expect(dayName("2025-01-04")).toBe("day-2025-01-04");
    const onPage = carry("day-2025-01-04");
    expect(onPage["data-vt-name"]).toBe("");
    expect(onPage.style).toEqual({ "--vt": "day-2025-01-04" } as CSSProperties);
    const onStage = carryOnStage("vol-2025-01");
    expect(onStage["data-vt-stage"]).toBe("");
    expect(onStage.style).toEqual({ "--vt": "vol-2025-01" } as CSSProperties);
  });
});
