import { describe, expect, test } from "bun:test";
import { planTravel, type ShelfPositions } from "./shelf-travel";

function shelf(
  tiers: Record<string, [number, number]>,
  books: Record<string, [string, number, number]>
): ShelfPositions {
  return {
    books: new Map(
      Object.entries(books).map(([key, [tier, x, y]]) => [
        key,
        { box: { x, y }, tier },
      ])
    ),
    tiers: new Map(
      Object.entries(tiers).map(([key, [x, y]]) => [key, { x, y }])
    ),
  };
}

describe("shelf travel", () => {
  test("nothing moves when the layout is the same", () => {
    const layout = shelf({ a: [0, 0] }, { jan: ["a", 10, 20] });
    const plan = planTravel(layout, layout);
    expect(plan.books).toEqual([]);
    expect(plan.tiers).toEqual([]);
    expect(plan.arrivals).toEqual([]);
    expect(plan.newTiers).toEqual([]);
  });

  test("turning the case over moves the planks, and the books ride along", () => {
    const before = shelf(
      { y2024: [0, 200], y2025: [0, 0] },
      { dec24: ["y2024", 10, 220], jan25: ["y2025", 10, 20] }
    );
    const after = shelf(
      { y2024: [0, 0], y2025: [0, 200] },
      { dec24: ["y2024", 10, 20], jan25: ["y2025", 10, 220] }
    );
    const plan = planTravel(before, after);
    expect(plan.tiers).toEqual([
      { dx: 0, dy: 200, key: "y2024" },
      { dx: 0, dy: -200, key: "y2025" },
    ]);
    // The books moved only with their planks, so they have no travel of their own.
    expect(plan.books).toEqual([]);
  });

  test("a book that wraps onto the next plank travels there itself", () => {
    const before = shelf(
      { a: [0, 0] },
      { feb: ["a", 60, 20], jan: ["a", 10, 20], mar: ["a", 110, 20] }
    );
    const after = shelf(
      { a: [0, 0], mar: [0, 150] },
      { feb: ["a", 60, 20], jan: ["a", 10, 20], mar: ["mar", 10, 170] }
    );
    const plan = planTravel(before, after);
    expect(plan.newTiers).toEqual(["mar"]);
    expect(plan.books).toEqual([{ dx: 100, dy: -150, key: "mar" }]);
  });

  test("a plank that moves and a book that changes plank are both accounted for", () => {
    const before = shelf(
      { a: [0, 0], b: [0, 200] },
      { one: ["a", 10, 20], two: ["b", 10, 220] }
    );
    // b moves up by 100; "one" leaves a for b and must arrive at its slot there.
    const after = shelf(
      { a: [0, 0], b: [0, 100] },
      { one: ["b", 60, 120], two: ["b", 10, 120] }
    );
    const plan = planTravel(before, after);
    expect(plan.tiers).toEqual([{ dx: 0, dy: 100, key: "b" }]);
    expect(plan.books).toEqual([{ dx: -50, dy: -200, key: "one" }]);
  });

  test("books with no old place are arrivals, and sub-pixel shifts are stillness", () => {
    const before = shelf({ a: [0, 0] }, { jan: ["a", 10, 20] });
    const after = shelf(
      { a: [0, 0.3] },
      { jan: ["a", 10.2, 20.4], w01: ["a", 60, 20] }
    );
    const plan = planTravel(before, after);
    expect(plan.arrivals).toEqual(["w01"]);
    expect(plan.books).toEqual([]);
    expect(plan.tiers).toEqual([]);
  });
});
