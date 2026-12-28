// Day One's JSON export: a zip with `Journal.json` (one per journal) and
// `photos/`, `videos/`, `audios/`, `pdfs/` folders. Each entry has a UTC
// creation date and the time zone it was written in, Markdown text with
// Day One's own escaping, tags, and moments that point at the media files
// by MD5. Two entries on one day become one page, one below the other.

import { isIsoDate, type Mood } from "@repo/mongo/shared";
import {
  contentTypeForExtension,
  type ImportPlan,
  type PlannedMedia,
  type PlannedPage,
  type SkippedFile,
  splitLeadingHeading,
} from "./plan";
import {
  basenameOf,
  extensionOf,
  type ImportFile,
  type ImportSource,
} from "./source";

interface DayOneMoment {
  identifier?: string;
  md5?: string;
  type?: string;
}

interface DayOneEntry {
  audios?: DayOneMoment[];
  creationDate?: string;
  isAllDay?: boolean;
  pdfAttachments?: DayOneMoment[];
  photos?: DayOneMoment[];
  starred?: boolean;
  tags?: string[];
  text?: string;
  timeZone?: string;
  uuid?: string;
  videos?: DayOneMoment[];
}

interface DayOneJournal {
  entries?: DayOneEntry[];
  metadata?: { version?: string };
}

/** True when the source holds at least one Day One journal file. */
export async function isDayOne(source: ImportSource): Promise<boolean> {
  return (await journalFiles(source)).length > 0;
}

async function journalFiles(source: ImportSource): Promise<ImportFile[]> {
  const candidates = source.files.filter(
    (file) => extensionOf(file.path) === "json" && !file.path.includes("/")
  );
  const found: ImportFile[] = [];
  for (const file of candidates) {
    // biome-ignore lint/performance/noAwaitInLoops: a handful of small files, read in turn
    const text = await file.text();
    if (text.includes('"entries"') && text.includes('"creationDate"')) {
      found.push(file);
    }
  }
  return found;
}

const MOMENT_LINK = /^[ \t]*!\[[^\]]*\]\(dayone-moment:\/\/?[^)]*\)[ \t]*$/gm;
/** Punctuation Day One escapes that never changes how a line is read. */
const SAFE_ESCAPES = /\\([.!,?'":;()])/g;
/** Escapes that only matter at the start of a line, where they stay. */
const MIDLINE_ESCAPES = /(?<=\S[^\n]*?)\\([-+#>])/g;
const MEDIA_FOLDER = /^(photos|videos)\//;

/** Day One escapes every full stop and bracket; prose should not read that way. */
export function unescapeDayOne(text: string): string {
  return text.replace(SAFE_ESCAPES, "$1").replace(MIDLINE_ESCAPES, "$1");
}

/** The civil date and hour where the entry was written, from a UTC instant. */
export function localDateAndHour(
  iso: string,
  timeZone: string | undefined
): { date: string; hour: number } | null {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) {
    return null;
  }
  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat("en-CA", {
      day: "2-digit",
      hour: "2-digit",
      hour12: false,
      month: "2-digit",
      timeZone: timeZone || "UTC",
      year: "numeric",
    });
  } catch {
    formatter = new Intl.DateTimeFormat("en-CA", {
      day: "2-digit",
      hour: "2-digit",
      hour12: false,
      month: "2-digit",
      timeZone: "UTC",
      year: "numeric",
    });
  }
  const parts = new Map(
    formatter.formatToParts(instant).map((part) => [part.type, part.value])
  );
  const date = `${parts.get("year")}-${parts.get("month")}-${parts.get("day")}`;
  // "24" is how some engines write midnight with hour12 off.
  const hour = Number(parts.get("hour")) % 24;
  return isIsoDate(date) ? { date, hour } : null;
}

function mediaFor(
  entry: DayOneEntry,
  byMd5: Map<string, ImportFile>,
  skipped: SkippedFile[]
): PlannedMedia[] {
  const media: PlannedMedia[] = [];
  for (const moment of [...(entry.photos ?? []), ...(entry.videos ?? [])]) {
    const key = moment.md5 ?? moment.identifier;
    if (!key) {
      continue;
    }
    const file = byMd5.get(key.toLowerCase());
    if (!file) {
      skipped.push({
        path: `${key}.${moment.type ?? "?"}`,
        reason:
          "The journal lists this photo or video but the export does not contain it.",
      });
      continue;
    }
    const contentType = contentTypeForExtension(extensionOf(file.path));
    if (!contentType) {
      skipped.push({
        path: file.path,
        reason: `The shelf does not keep .${extensionOf(file.path)} files yet.`,
      });
      continue;
    }
    media.push({ contentType, file, source: `dayone:${key.toLowerCase()}` });
  }
  const others =
    (entry.audios?.length ?? 0) + (entry.pdfAttachments?.length ?? 0);
  if (others > 0) {
    skipped.push({
      path: entry.uuid ?? "entry",
      reason: `${others} audio or PDF attachment${others === 1 ? "" : "s"} left behind; the shelf keeps photos and video.`,
    });
  }
  return media;
}

function pageFor(
  entry: DayOneEntry,
  byMd5: Map<string, ImportFile>,
  skipped: SkippedFile[]
): PlannedPage | null {
  const when = entry.creationDate
    ? localDateAndHour(entry.creationDate, entry.timeZone)
    : null;
  if (!when) {
    skipped.push({
      path: entry.uuid ?? "entry",
      reason: "The entry has no readable creation date.",
    });
    return null;
  }
  const raw = (entry.text ?? "").replace(MOMENT_LINK, "");
  const { body, title } = splitLeadingHeading(unescapeDayOne(raw));
  const tags = [...(entry.tags ?? [])];
  if (entry.starred) {
    tags.push("starred");
  }
  return {
    body,
    date: when.date,
    media: mediaFor(entry, byMd5, skipped),
    mood: null as Mood | null,
    source: `dayone:${entry.uuid ?? `${entry.creationDate}`}`,
    tags,
    title,
    writtenHour: entry.isAllDay ? null : when.hour,
  };
}

export async function planDayOne(source: ImportSource): Promise<ImportPlan> {
  const skipped: SkippedFile[] = [];
  const byMd5 = new Map<string, ImportFile>();
  for (const file of source.files) {
    const name = basenameOf(file.path);
    const stem = name.slice(
      0,
      name.lastIndexOf(".") === -1 ? undefined : name.lastIndexOf(".")
    );
    if (MEDIA_FOLDER.test(file.path)) {
      byMd5.set(stem.toLowerCase(), file);
    }
  }
  const pages: PlannedPage[] = [];
  for (const file of await journalFiles(source)) {
    let journal: DayOneJournal;
    try {
      // biome-ignore lint/performance/noAwaitInLoops: journals are read one after another
      journal = JSON.parse(await file.text()) as DayOneJournal;
    } catch {
      skipped.push({
        path: file.path,
        reason: "The journal file is not valid JSON.",
      });
      continue;
    }
    for (const entry of journal.entries ?? []) {
      const page = pageFor(entry, byMd5, skipped);
      if (page) {
        pages.push(page);
      }
    }
  }
  return { dialect: "dayone", pages, skipped, volumes: [] };
}
