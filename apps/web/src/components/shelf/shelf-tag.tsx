import {
  formatCount,
  formatShortDate,
  periodLabel,
  plural,
  type Volume,
} from "@repo/mongo/shared";
import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { clamp } from "#/lib/springs";
import type { ShelfMotion } from "./shelf-motion";

/** Room between the label and the book, and from the edges of the window. */
const ABOVE = 22;
const BELOW = 40;
const EDGE = 8;

interface ShelfTagProps {
  controller: ShelfMotion;
  volume: Volume | null;
}

/**
 * The label over a pointed-at book: what it is, how much is in it, when. It
 * sits above the spine (above the finger, on a phone) and fades rather than
 * jumps. Hidden from assistive tech: the spine's own label says the same.
 */
export function ShelfTag({ controller, volume }: ShelfTagProps) {
  const ref = useRef<HTMLDivElement>(null);
  // Keep the last volume so the label can fade out with its words still on it.
  const [shown, setShown] = useState<Volume | null>(null);
  if (volume && volume !== shown) {
    setShown(volume);
  }

  useLayoutEffect(() => {
    const el = ref.current;
    if (!(el && volume)) {
      return;
    }
    const rect = controller.rectOf(volume.periodKey);
    if (!rect) {
      return;
    }
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    let y = rect.top - height - ABOVE;
    if (y < EDGE) {
      y = rect.bottom + BELOW;
    }
    const x = clamp(
      rect.left + rect.width / 2 - width / 2,
      EDGE,
      window.innerWidth - width - EDGE
    );
    el.style.transform = `translate(${x}px, ${y}px)`;
  }, [controller, volume]);

  if (!shown) {
    return null;
  }
  const span =
    shown.firstEntry && shown.lastEntry
      ? `${formatShortDate(shown.firstEntry)}${
          shown.firstEntry === shown.lastEntry
            ? ""
            : ` to ${formatShortDate(shown.lastEntry)}`
        }`
      : null;
  return createPortal(
    <div
      aria-hidden="true"
      className={volume ? "shelf-tag is-on" : "shelf-tag"}
      ref={ref}
    >
      <b>{shown.title}</b>
      {shown.named ? <em>{periodLabel(shown.periodKey)}</em> : null}
      {shown.subtitle ? <em>{shown.subtitle}</em> : null}
      <span className="shelf-tag-line">
        {plural(shown.entries, "page")} · {formatCount(shown.words)} words
        {shown.mediaCount > 0 ? ` · ${plural(shown.mediaCount, "clip")}` : ""}
      </span>
      {span ? <span className="shelf-tag-line">{span}</span> : null}
    </div>,
    document.body
  );
}
