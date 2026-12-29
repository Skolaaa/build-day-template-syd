import {
  formatCount,
  formatDayMonth,
  formatLongDate,
  formatShortDate,
  granularityOf,
  type Leaf,
  mediaUrl,
  periodLabel,
  periodRange,
  plural,
  spineFaceFor,
  type Volume,
  type VolumeLeaves,
} from "@repo/mongo/shared";
import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, Volume2, VolumeX } from "lucide-react";
import {
  type CSSProperties,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { MoodDot } from "#/components/journal/mood-dot";
import { BASE_LEAVES, leafWindow } from "#/lib/book-motion";
import { carryOnStage, dayName, volumeName } from "#/lib/page-motion";
import { setSoundOn, soundOn } from "#/lib/shelf-sound";
import { getVolumeLeavesFn } from "#/server/journal";
import type { FlyerState, ShelfMotion } from "./shelf-motion";
import { bindingFor, SpineFace } from "./spine";

/** Pages already fetched, or on their way, by volume. */
const leavesCache = new Map<string, Promise<VolumeLeaves>>();

/** The leaves of a volume, fetched once; a failure is forgotten so it can be tried again. */
export function loadLeaves(periodKey: string): Promise<VolumeLeaves> {
  const cached = leavesCache.get(periodKey);
  if (cached) {
    return cached;
  }
  const pending = getVolumeLeavesFn({ data: { periodKey } }).catch(
    (error: unknown) => {
      leavesCache.delete(periodKey);
      throw error;
    }
  );
  leavesCache.set(periodKey, pending);
  return pending;
}

/** Fetches a volume's pages ahead of time, so a pointed-at book opens on them at once. */
export function prefetchLeaves(periodKey: string): void {
  loadLeaves(periodKey).catch(() => undefined);
}

interface OpenBookProps {
  controller: ShelfMotion;
  currentYear: number;
  flyers: FlyerState[];
  onLanded: (key: string) => void;
  onPage: (key: string, page: number) => void;
  onPages: (key: string, pages: number) => void;
}

/**
 * The layer a chosen book travels in: a scrim over the page, the book
 * itself, and a bar along the foot. The controller moves the book; this
 * draws it, with the volume's real pages on its leaves.
 */
export function OpenBook({
  controller,
  currentYear,
  flyers,
  onLanded,
  onPage,
  onPages,
}: OpenBookProps) {
  const stageRef = useRef<HTMLDialogElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const [sound, setSound] = useState(false);
  useEffect(() => {
    setSound(soundOn());
  }, []);
  useLayoutEffect(() => {
    const stage = stageRef.current;
    const scrim = scrimRef.current;
    const bar = barRef.current;
    if (!(stage && scrim && bar)) {
      return;
    }
    return controller.attachStage(stage, scrim, bar);
  }, [controller]);

  const current = flyers.at(-1);
  const page = current?.page ?? 0;
  const pages = current?.pages ?? 0;
  const toggleSound = () => {
    setSoundOn(!sound);
    setSound(!sound);
  };

  return createPortal(
    <dialog
      aria-label={current ? `${current.volume.title}, open` : "A book"}
      aria-modal="true"
      className="shelf-stage"
      data-shelf-stage=""
      open
      ref={stageRef}
      tabIndex={-1}
    >
      <div className="shelf-scrim" ref={scrimRef} />
      {flyers.map((state) => (
        <Flyer
          controller={controller}
          currentYear={currentYear}
          key={state.key}
          onLanded={onLanded}
          onPage={onPage}
          onPages={onPages}
          state={state}
        />
      ))}
      <div className="shelf-bar" ref={barRef}>
        <button
          className="shelf-bar-button"
          onClick={() => controller.close()}
          type="button"
        >
          Put it back
        </button>
        <button
          aria-label="Previous page"
          className="shelf-bar-button shelf-bar-round"
          disabled={page === 0}
          onClick={() => controller.go(-1)}
          type="button"
        >
          <ChevronLeft aria-hidden="true" />
        </button>
        <span aria-live="polite" className="shelf-bar-where">
          {pages === 0 ? "No pages yet" : `${page + 1} of ${pages}`}
        </span>
        <button
          aria-label="Next page"
          className="shelf-bar-button shelf-bar-round"
          disabled={page >= pages - 1}
          onClick={() => controller.go(1)}
          type="button"
        >
          <ChevronRight aria-hidden="true" />
        </button>
        {current?.sample ? (
          <Link className="shelf-bar-button" to="/login">
            Start your own shelf
          </Link>
        ) : null}
        {current && !current.sample ? (
          <Link
            className="shelf-bar-button"
            params={{ periodKey: current.key }}
            to="/volume/$periodKey"
          >
            The whole volume
          </Link>
        ) : null}
        <button
          aria-label={sound ? "Turn the sound off" : "Turn the sound on"}
          aria-pressed={sound}
          className="shelf-bar-button shelf-bar-round"
          onClick={toggleSound}
          type="button"
        >
          {sound ? (
            <Volume2 aria-hidden="true" />
          ) : (
            <VolumeX aria-hidden="true" />
          )}
        </button>
      </div>
    </dialog>,
    document.body
  );
}

interface FlyerProps {
  controller: ShelfMotion;
  currentYear: number;
  onLanded: (key: string) => void;
  onPage: (key: string, page: number) => void;
  onPages: (key: string, pages: number) => void;
  state: FlyerState;
}

/** One book out of the shelf: its boards, block, spine, leaves and cover. */
function Flyer({
  controller,
  currentYear,
  onLanded,
  onPage,
  onPages,
  state,
}: FlyerProps) {
  const { focus, given, key, page, pages, sample, volume } = state;
  const ref = useRef<HTMLDivElement>(null);
  const [data, setData] = useState<VolumeLeaves | null>(null);
  const [failed, setFailed] = useState(false);
  const hooks = useRef({ onLanded, onPage });
  useEffect(() => {
    hooks.current = { onLanded, onPage };
  });

  useEffect(() => {
    if (given) {
      return;
    }
    let wanted = true;
    loadLeaves(key)
      .then((leaves) => {
        if (wanted) {
          setData(leaves);
        }
      })
      .catch(() => {
        if (wanted) {
          setFailed(true);
        }
      });
    return () => {
      wanted = false;
    };
  }, [key, given]);

  const leavesData = given ?? data;
  useEffect(() => {
    if (leavesData && leavesData.leaves.length !== pages) {
      onPages(key, leavesData.leaves.length);
    }
  }, [leavesData, key, pages, onPages]);

  // The book leaves the shelf the moment its markup is on the page.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    controller.fly(key, el, volume.entries, focus, {
      onLanded: () => hooks.current.onLanded(key),
      onPage: (next) => hooks.current.onPage(key, next),
    });
  }, [controller, key, volume.entries, focus]);

  useLayoutEffect(() => {
    controller.setPages(key, pages);
  }, [controller, key, pages]);

  // Only the leaves near the open page are mounted; tell the controller which.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) {
      controller.syncLeaves(key, el);
    }
  });

  const binding = bindingFor(volume, currentYear);
  const face = spineFaceFor(volume);
  const mounted = leafWindow(page, pages);

  return (
    <div
      className="shelf-vol"
      data-foil={binding.foil}
      data-ink={binding.ink}
      data-vt-stage=""
      ref={ref}
      style={{ ...binding.style, "--vt": volumeName(key) } as CSSProperties}
    >
      <div className="vol-back" data-part="back" />
      <div className="vol-edge vol-edge-h" data-part="top" />
      <div className="vol-edge vol-edge-h" data-part="bottom" />
      <div className="vol-edge" data-part="side" />
      <div
        className="spine vol-spine"
        data-foil={binding.foil}
        data-ink={binding.ink}
        data-part="spine"
      >
        <SpineFace volume={volume} />
      </div>
      {mounted.map((index) => (
        <LeafEl
          data={leavesData}
          failed={failed}
          index={index}
          key={index}
          page={page}
          pages={pages}
          sample={sample === true}
          volume={volume}
        />
      ))}
      <div className="leaf leaf-cover" data-part="cover">
        <div className="face cover-front">
          <div className="cover-plate">
            <strong className="cover-title">{face.title}</strong>
            {face.foot ? <span className="cover-foot">{face.foot}</span> : null}
            {volume.subtitle ? (
              <em className="cover-sub">{volume.subtitle}</em>
            ) : null}
          </div>
          <div className="shade" />
        </div>
        <div className="face face-back cover-inside">
          <div className="shade" />
        </div>
      </div>
    </div>
  );
}

interface LeafElProps {
  data: VolumeLeaves | null;
  failed: boolean;
  index: number;
  page: number;
  pages: number;
  /** The door's sample shelf: the ways out lead to sign-in. */
  sample: boolean;
  volume: Volume;
}

/** A leaf has two faces: a page on the front, and on the back the day's picture. */
function LeafEl({
  data,
  failed,
  index,
  page,
  pages,
  sample,
  volume,
}: LeafElProps) {
  const showing =
    index === BASE_LEAVES + page || index === BASE_LEAVES + page - 1;
  const number = index - BASE_LEAVES;
  const leaf = number >= 0 ? data?.leaves[number] : undefined;
  let front: React.ReactNode = null;
  if (number >= 0) {
    if (leaf) {
      front = (
        <PageFace
          leaf={leaf}
          number={number + 1}
          pages={pages}
          sample={sample}
        />
      );
    } else if (failed) {
      front = <PageTrouble volume={volume} />;
    } else {
      front = <PageWaiting />;
    }
  }
  let back: React.ReactNode = null;
  if (index === BASE_LEAVES - 1) {
    back = <Frontispiece calendar={data?.calendar ?? null} volume={volume} />;
  } else if (number >= 0 && number === pages - 1) {
    back = <Colophon sample={sample} volume={data?.volume ?? volume} />;
  } else if (leaf) {
    back = <Print leaf={leaf} />;
  }
  return (
    <div
      aria-hidden={showing ? undefined : true}
      className="leaf"
      data-leaf={index}
    >
      <div className="face page">
        {front}
        <div className="shade" />
      </div>
      <div className="face face-back page">
        {back}
        <div className="shade" />
      </div>
    </div>
  );
}

function keyedParagraphs(
  paragraphs: string[]
): { key: string; text: string }[] {
  const keyed: { key: string; text: string }[] = [];
  for (const [n, text] of paragraphs.entries()) {
    keyed.push({ key: `${n}-${text.length}`, text });
  }
  return keyed;
}

/** A day on a page: its date, title, as much of it as fits, and the way to the rest. */
function PageFace({
  leaf,
  number,
  pages,
  sample,
}: {
  leaf: Leaf;
  number: number;
  pages: number;
  sample: boolean;
}) {
  return (
    <>
      <time className="page-date" dateTime={leaf.date}>
        {formatLongDate(leaf.date)}
      </time>
      <h2 className="page-title" {...carryOnStage(dayName(leaf.date))}>
        {leaf.title || <span className="page-untitled">Untitled</span>}
        <MoodDot mood={leaf.mood} />
      </h2>
      {keyedParagraphs(leaf.paragraphs).map(({ key, text }) => (
        <p key={key}>{text}</p>
      ))}
      <footer className="page-foot">
        {sample ? (
          <Link to="/login">Start your own shelf</Link>
        ) : (
          <Link params={{ date: leaf.date }} to="/entry/$date">
            Read the whole day
          </Link>
        )}
        <span>
          {plural(leaf.words, "word")}
          {leaf.tags.length > 0 ? ` · ${leaf.tags.join(" · ")}` : ""}
        </span>
        <span>
          {number} of {pages}
        </span>
      </footer>
    </>
  );
}

function PageWaiting() {
  return (
    <div aria-hidden="true" className="page-waiting">
      <span className="page-waiting-line" />
      <span className="page-waiting-line" />
      <span className="page-waiting-line" />
    </div>
  );
}

function PageTrouble({ volume }: { volume: Volume }) {
  return (
    <p className="page-note">
      The pages did not come.{" "}
      <Link params={{ periodKey: volume.periodKey }} to="/volume/$periodKey">
        Open the volume
      </Link>{" "}
      instead.
    </p>
  );
}

/** The first spread: what the volume is, how much is in it, and its days. */
function Frontispiece({
  calendar,
  volume,
}: {
  calendar: Record<string, number> | null;
  volume: Volume;
}) {
  const clips =
    volume.mediaCount > 0 ? ` · ${plural(volume.mediaCount, "clip")}` : "";
  return (
    <div className="page-front">
      <h2 className="page-title">{volume.title}</h2>
      {volume.named ? (
        <p className="page-sub">{periodLabel(volume.periodKey)}</p>
      ) : null}
      {volume.subtitle ? (
        <p className="page-sub page-sub-italic">{volume.subtitle}</p>
      ) : null}
      <p className="page-sub">
        {plural(volume.daysWritten, "day")} written ·{" "}
        {formatCount(volume.words)} words{clips}
      </p>
      <Calendar calendar={calendar ?? {}} periodKey={volume.periodKey} />
    </div>
  );
}

const WEEK = 7;
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

interface Cell {
  key: string;
  label: string;
  written: boolean;
}

/** The days of a week or month, Monday first; the months of a year. */
function calendarCells(
  periodKey: string,
  calendar: Record<string, number>
): Cell[] {
  if (granularityOf(periodKey) === "year") {
    return MONTHS.map((label, n) => {
      const prefix = `${periodKey}-${String(n + 1).padStart(2, "0")}`;
      const days = Object.keys(calendar).filter((date) =>
        date.startsWith(prefix)
      );
      return {
        key: prefix,
        label: days.length > 0 ? `${label} ${days.length}` : label,
        written: days.length > 0,
      };
    });
  }
  const { end, start } = periodRange(periodKey);
  const [y, m, d] = start.split("-").map(Number);
  const day = new Date(y ?? 0, (m ?? 1) - 1, d ?? 1);
  const cells: Cell[] = [];
  const lead = (day.getDay() + WEEK - 1) % WEEK;
  for (let i = 0; i < lead; i += 1) {
    cells.push({ key: `lead-${i}`, label: "", written: false });
  }
  for (;;) {
    const iso = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
    cells.push({
      key: iso,
      label: String(day.getDate()),
      written: iso in calendar,
    });
    if (iso >= end) {
      break;
    }
    day.setDate(day.getDate() + 1);
  }
  return cells;
}

function Calendar({
  calendar,
  periodKey,
}: {
  calendar: Record<string, number>;
  periodKey: string;
}) {
  const year = granularityOf(periodKey) === "year";
  return (
    <div
      aria-hidden="true"
      className={year ? "page-cal page-cal-year" : "page-cal"}
    >
      {calendarCells(periodKey, calendar).map((cell) => (
        <span
          className={year ? "page-cal-month" : "page-cal-day"}
          data-written={cell.written ? "" : undefined}
          key={cell.key}
        >
          {cell.label}
        </span>
      ))}
    </div>
  );
}

/** The print's frame; the picture is fitted into it whatever its own shape. */
const PRINT_WIDTH = 400;
const PRINT_HEIGHT = 300;

/** The day's first picture, stuck in a little crooked, with its caption. */
function Print({ leaf }: { leaf: Leaf }) {
  const { print } = leaf;
  if (!print) {
    return null;
  }
  const src = print.kind === "video" ? print.posterKey : print.key;
  return (
    <figure className="page-print">
      {src ? (
        <img
          alt={print.caption ?? `From ${formatLongDate(leaf.date)}`}
          decoding="async"
          height={PRINT_HEIGHT}
          loading="lazy"
          src={mediaUrl(src)}
          width={PRINT_WIDTH}
        />
      ) : (
        <div className="page-print-clip">A clip from this day</div>
      )}
      <figcaption>{print.caption ?? formatDayMonth(leaf.date)}</figcaption>
    </figure>
  );
}

/** The back of the last leaf: the volume in a line, and the way to all of it. */
function Colophon({ sample, volume }: { sample: boolean; volume: Volume }) {
  const span =
    volume.firstEntry && volume.lastEntry
      ? `${formatShortDate(volume.firstEntry)} to ${formatShortDate(volume.lastEntry)}`
      : null;
  return (
    <div className="page-colophon">
      <p>
        {plural(volume.daysWritten, "day")}, {formatCount(volume.words)} words.
      </p>
      {span ? <p>{span}</p> : null}
      {sample ? (
        <Link to="/login">Start your own shelf</Link>
      ) : (
        <Link params={{ periodKey: volume.periodKey }} to="/volume/$periodKey">
          The whole volume
        </Link>
      )}
    </div>
  );
}
