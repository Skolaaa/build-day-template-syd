import {
  periodSpanLabel,
  plural,
  type ShelfOrder,
  type Volume,
  type VolumeLeaves,
} from "@repo/mongo/shared";
import { useNavigate } from "@tanstack/react-router";
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useElementWidth } from "#/hooks/use-element-width";
import { lastVolume, motionAllowed, volumeName } from "#/lib/page-motion";
import {
  CASE_PADDING,
  DEFAULT_WIDTH,
  layoutCase,
  rowSpan,
  type Tally,
} from "#/lib/shelf-layout";
import { planTravel } from "#/lib/shelf-travel";
import { OpenBook, prefetchLeaves } from "./open-book";
import { useShelfMotion } from "./shelf-motion";
import { ShelfTag } from "./shelf-tag";
import { Spine, UnopenedSpine } from "./spine";
import { cancelTravel, collectPositions, playTravel } from "./travel";

/** The settings preview draws spines at this fraction of their size. */
const MINI_SCALE = 0.6;
/** How long the books take to settle when the shelf first appears. */
const SETTLE_MS = 1400;

/** Where each arrow key takes the focus: along the shelf, or up and down it. */
const ARROWS: Record<string, { along: number; down: number }> = {
  ArrowDown: { along: 0, down: 1 },
  ArrowLeft: { along: -1, down: 0 },
  ArrowRight: { along: 1, down: 0 },
  ArrowUp: { along: 0, down: -1 },
};

interface BookcaseProps {
  /** The period the reader is in now; shown as an unopened spine until written in. */
  currentPeriodKey: string;
  mini?: boolean;
  /** Which year takes the top shelf. */
  order?: ShelfOrder;
  /** Pages for books with no journal behind them: the door's sample shelf. */
  sampleLeaves?: (volume: Volume) => VolumeLeaves;
  volumes: Volume[];
}

export function Bookcase({
  volumes,
  currentPeriodKey,
  mini = false,
  order = "newest",
  sampleLeaves,
}: BookcaseProps) {
  const navigate = useNavigate();
  const ref = useRef<HTMLElement>(null);
  const width = useElementWidth(ref, DEFAULT_WIDTH);
  // Books settle in once, on arrival; a later re-layout just moves them.
  const [entering, setEntering] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setEntering(false), SETTLE_MS);
    return () => clearTimeout(timer);
  }, []);
  const scale = mini ? MINI_SCALE : 1;
  const currentYear = Number(currentPeriodKey.slice(0, 4));
  const { lastRowOfTier, plankCount, rows, tallies } = layoutCase(
    volumes,
    currentPeriodKey,
    width - CASE_PADDING * scale,
    scale,
    order
  );
  // The full-size shelf is alive: books tip when pointed at and open in
  // place. The settings preview is a picture of the shelf, and a click there
  // goes to the volume's page.
  const motion = useShelfMotion(ref, volumes, !mini, {
    leavesFor: sampleLeaves,
    onPoint: sampleLeaves ? undefined : prefetchLeaves,
  });
  const open = (volume: Volume, viaKeyboard: boolean) => {
    if (mini) {
      // Named before the page changes, so the spine grows into the title.
      const spine = ref.current?.querySelector<HTMLElement>(
        `.spine[data-key="${volume.periodKey}"]`
      );
      if (spine) {
        spine.dataset.vtName = "";
        spine.style.setProperty("--vt", volumeName(volume.periodKey));
      }
      lastVolume.key = volume.periodKey;
      navigate({
        params: { periodKey: volume.periodKey },
        to: "/volume/$periodKey",
      });
      return;
    }
    motion.open(volume, viaKeyboard);
  };
  const pointedVolume =
    volumes.find((volume) => volume.periodKey === motion.pointed) ?? null;
  // The book the reader last had the pages of carries the volume's name, so
  // the title of that page can fold back into its spine. A book in the air
  // carries it instead while it is out.
  const carried = motion.flyers.some((flyer) => flyer.key === lastVolume.key)
    ? null
    : lastVolume.key;

  // When the shelf is laid out again (turned over, divided by a different
  // period, wrapped to a new width, a book grown thicker) the books travel
  // to their new places. Their old places are read while the old layout is
  // still on the page, and the plan is played once the new one is.
  const layoutKey = useMemo(
    () =>
      [
        mini ? "mini" : "full",
        order,
        currentPeriodKey,
        width,
        ...volumes.map((volume) => `${volume.periodKey}:${volume.entries}`),
      ].join("|"),
    [currentPeriodKey, mini, order, volumes, width]
  );
  const laidOut = useRef<string | null>(null);
  const before =
    laidOut.current !== null && laidOut.current !== layoutKey && ref.current
      ? collectPositions(ref.current)
      : null;
  useLayoutEffect(() => {
    laidOut.current = layoutKey;
    const section = ref.current;
    if (!(before && section) || entering || !motionAllowed()) {
      return;
    }
    cancelTravel(section);
    playTravel(section, planTravel(before, collectPositions(section)));
  }, [before, entering, layoutKey]);

  // Left and right walk along the shelf, wrapping at the ends; up and down
  // step between planks, so the whole bookcase reads as one piece of
  // furniture rather than a list of buttons.
  const onKeyDown = useCallback((event: KeyboardEvent<HTMLButtonElement>) => {
    const step = ARROWS[event.key];
    if (!step) {
      return;
    }
    const bookcase = event.currentTarget.closest(".bookcase");
    if (!bookcase) {
      return;
    }
    const planks = [...bookcase.querySelectorAll(".shelf-books")].map(
      (shelf) => [...shelf.querySelectorAll<HTMLButtonElement>(".spine")]
    );
    const plankIndex = planks.findIndex((shelf) =>
      shelf.includes(event.currentTarget)
    );
    const plank = planks[plankIndex];
    if (!plank) {
      return;
    }
    event.preventDefault();
    if (step.along !== 0) {
      const books = planks.flat();
      const index = books.indexOf(event.currentTarget);
      books[(index + step.along + books.length) % books.length]?.focus();
      return;
    }
    const target = planks[plankIndex + step.down];
    if (!target) {
      return;
    }
    const col = plank.indexOf(event.currentTarget);
    target[Math.min(col, target.length - 1)]?.focus();
  }, []);

  // Books settle in order down the case, whichever way it is turned.
  const settleFrom: number[] = [];
  let settled = 0;
  for (const row of rows) {
    settleFrom.push(settled);
    settled += row.volumes.length + (row.unopened ? 1 : 0);
  }
  return (
    <section
      aria-label="Bookcase"
      className={mini ? "bookcase shelf-mini" : "bookcase"}
      data-entering={entering ? "" : undefined}
      data-live={motion.controller ? "" : undefined}
      ref={ref}
    >
      <div className="shelf-case">
        <div aria-hidden="true" className="shelf-top" />
        {rows.map((row, rowIndex) => {
          const [first, last] = rowSpan(row, currentPeriodKey);
          const from = settleFrom[rowIndex] ?? 0;
          const split = (plankCount.get(row.tier) ?? 1) > 1;
          const closes = lastRowOfTier.get(row.tier) === row.key;
          return (
            <div className="shelf-tier" data-tier={row.key} key={row.key}>
              <div className="shelf-books">
                {row.volumes.map((volume, bookIndex) => (
                  <Spine
                    currentYear={currentYear}
                    index={from + bookIndex}
                    key={volume.periodKey}
                    onKeyDown={onKeyDown}
                    onOpen={(viaKeyboard) => open(volume, viaKeyboard)}
                    volume={volume}
                    vtName={
                      volume.periodKey === carried
                        ? volumeName(volume.periodKey)
                        : undefined
                    }
                  />
                ))}
                {row.unopened ? (
                  <UnopenedSpine
                    index={from + row.volumes.length}
                    onKeyDown={onKeyDown}
                    onStart={() => navigate({ to: "/write" })}
                    periodKey={currentPeriodKey}
                  />
                ) : null}
              </div>
              <Plank
                label={
                  row.tier === "years" ? periodSpanLabel(first, last) : row.tier
                }
                span={
                  split && row.tier !== "years"
                    ? periodSpanLabel(first, last)
                    : null
                }
                tally={closes && !mini ? tallies.get(row.tier) : undefined}
              />
            </div>
          );
        })}
      </div>
      {motion.controller ? (
        <ShelfTag controller={motion.controller} volume={pointedVolume} />
      ) : null}
      {motion.controller && motion.flyers.length > 0 ? (
        <OpenBook
          controller={motion.controller}
          currentYear={currentYear}
          flyers={motion.flyers}
          onLanded={motion.onLanded}
          onPage={motion.onPage}
          onPages={motion.onPages}
        />
      ) : null}
    </section>
  );
}

/**
 * The board the books stand on, with the year cut into its front edge the
 * way a maker's mark is, and the stretch of the year if it needed more than
 * one plank. The last plank of a year carries how many days have a page.
 */
function Plank({
  label,
  span,
  tally,
}: {
  label: string;
  span: string | null;
  tally: Tally | undefined;
}) {
  return (
    <div className="shelf-plank">
      <span className="shelf-carve shelf-carve-year">{label}</span>
      {span ? (
        <span className="shelf-carve shelf-carve-span">{span}</span>
      ) : null}
      {tally ? (
        <span className="shelf-carve shelf-carve-tally">
          {plural(tally.volumes, "volume")} · {plural(tally.days, "day")}
        </span>
      ) : null}
    </div>
  );
}
