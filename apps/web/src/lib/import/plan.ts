// What an import has worked out before anything is written: the pages it
// will send, the clips it will attach to each, and what it had to leave
// behind. Every dialect (Day One, a Markdown folder, one of our own exports)
// produces this and the runner takes it from there.

import {
  BODY_MAX_LENGTH,
  type JournalSettings,
  MEDIA_CONTENT_TYPES,
  type MediaContentType,
  type Mood,
  TAG_MAX_COUNT,
  TAG_MAX_LENGTH,
  TITLE_MAX_LENGTH,
  type VolumeMetaExport,
} from "@repo/mongo/shared";
import type { ImportFile } from "./source";

export type Dialect = "dayone" | "markdown" | "shelf";

export interface PlannedMedia {
  caption?: string;
  contentType: MediaContentType;
  file: ImportFile;
  source: string;
}

export interface PlannedPage {
  body: string;
  date: string;
  media: PlannedMedia[];
  mood: Mood | null;
  source: string;
  tags: string[];
  title: string;
  writtenHour: number | null;
}

export interface SkippedFile {
  path: string;
  reason: string;
}

export interface ImportPlan {
  dialect: Dialect;
  pages: PlannedPage[];
  settings?: JournalSettings;
  skipped: SkippedFile[];
  volumes: VolumeMetaExport[];
}

const EXTENSION_TYPES: Record<string, MediaContentType> = {
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  mov: "video/quicktime",
  mp4: "video/mp4",
  png: "image/png",
  webm: "video/webm",
  webp: "image/webp",
};

/** The content type for a clip's file extension, or null for a kind the shelf does not keep. */
export function contentTypeForExtension(
  extension: string
): MediaContentType | null {
  return EXTENSION_TYPES[extension.toLowerCase()] ?? null;
}

export function keptExtensions(): string {
  return Object.values(MEDIA_CONTENT_TYPES).join(", ");
}

/**
 * Trims a page to what the shelf accepts rather than having the server
 * refuse the whole batch over one long title, and says what was trimmed.
 */
export function fitPage(
  page: PlannedPage,
  warn: (what: string) => void
): PlannedPage {
  let { body, title } = page;
  if (title.length > TITLE_MAX_LENGTH) {
    title = title.slice(0, TITLE_MAX_LENGTH).trimEnd();
    warn(
      `The title of ${page.date} was cut to ${TITLE_MAX_LENGTH} characters.`
    );
  }
  if (body.length > BODY_MAX_LENGTH) {
    body = `${body.slice(0, BODY_MAX_LENGTH - 1)}…`;
    warn(`The page for ${page.date} was cut at ${BODY_MAX_LENGTH} characters.`);
  }
  const tags = [
    ...new Set(
      page.tags
        .map((tag) => tag.trim().toLowerCase().slice(0, TAG_MAX_LENGTH))
        .filter((tag) => tag.length > 0)
    ),
  ];
  if (tags.length > TAG_MAX_COUNT) {
    warn(
      `${page.date} had more than ${TAG_MAX_COUNT} tags; the rest were dropped.`
    );
  }
  return { ...page, body, tags: tags.slice(0, TAG_MAX_COUNT), title };
}

/** Pages in the order they are written: by day, then by the hour they were started. */
export function sortPages(pages: PlannedPage[]): PlannedPage[] {
  return [...pages].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      (a.writtenHour ?? 0) - (b.writtenHour ?? 0) ||
      a.source.localeCompare(b.source)
  );
}

const HEADING_LINE = /^#{1,2}\s+(.+?)\s*#*\s*$/;
const BOLD_LINE = /^\*\*([^*]+)\*\*$/;
const CRLF = /\r\n/g;

/** A heading on the first line is the page's title; the rest is the body. */
export function splitLeadingHeading(text: string): {
  body: string;
  title: string;
} {
  const lines = text.replace(CRLF, "\n").split("\n");
  let index = 0;
  while (index < lines.length && (lines[index] ?? "").trim().length === 0) {
    index += 1;
  }
  const first = lines[index] ?? "";
  const heading = HEADING_LINE.exec(first);
  const bold = BOLD_LINE.exec(first.trim());
  const title = heading?.[1] ?? bold?.[1];
  if (!title) {
    return { body: text.replace(CRLF, "\n").trim(), title: "" };
  }
  return {
    body: lines
      .slice(index + 1)
      .join("\n")
      .trim(),
    title: title.trim(),
  };
}
