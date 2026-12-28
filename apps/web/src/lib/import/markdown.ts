// A folder of Markdown pages, one per day: Obsidian daily notes, Logseq
// journals, a Day One Markdown export, or an export from this shelf. The
// date comes from the file name or the front matter; images and clips the
// page links to are attached from the same folder and the links come out of
// the text. An export of our own also carries the named volumes and the
// settings, which travel in two small JSON files beside the pages.

import {
  isIsoDate,
  isMood,
  isShelfOrder,
  isVolumePeriod,
  type JournalSettings,
  type Mood,
  type VolumeMetaExport,
} from "@repo/mongo/shared";
import { type FrontMatterValue, parseFrontMatter } from "../frontmatter";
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

const MARKDOWN_EXTENSIONS = new Set(["md", "markdown"]);
const DATE_IN_NAME = /(\d{4})[-_.]?(\d{2})[-_.]?(\d{2})/;
/**
 * `![caption](path)` or Obsidian's `![[file.png|caption]]`, found in one pass
 * so the clips keep the order they have in the text.
 */
const MEDIA_LINK =
  /!\[\[([^\]|]+)(?:\|([^\]]*))?\]\]|!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const BLANK_LINES = /\n{3,}/g;
const TAG_SEPARATORS = /[,\s]+/;
const LEADING_HASH = /^#/;
const HOUR_ONLY = /^\d{1,2}$/;
const ISO_HOUR = /T(\d{2}):/;
const CLOCK_HOUR = /\b(\d{1,2}):\d{2}/;
const HAS_SCHEME = /^[a-z]+:\/\//i;
const LEADING_DOT_SLASH = /^\.?\//;
const HOURS_IN_DAY = 24;

export const MANIFEST_PATH = "manifest.json";
export const VOLUMES_PATH = "volumes.json";
export const SETTINGS_PATH = "settings.json";

export function markdownFiles(source: ImportSource): ImportFile[] {
  return source.files.filter((file) =>
    MARKDOWN_EXTENSIONS.has(extensionOf(file.path))
  );
}

export function isMarkdownFolder(source: ImportSource): boolean {
  return markdownFiles(source).length > 0;
}

export function isShelfExport(source: ImportSource): boolean {
  return source.files.some((file) => file.path === MANIFEST_PATH);
}

/** The day a file is about, from its name first and its front matter second. */
export function dateOf(
  path: string,
  data: Record<string, FrontMatterValue>
): string | null {
  const fromName = DATE_IN_NAME.exec(basenameOf(path));
  if (fromName) {
    const date = `${fromName[1]}-${fromName[2]}-${fromName[3]}`;
    if (isIsoDate(date)) {
      return date;
    }
  }
  const fromMatter = data.date ?? data.created ?? data.day;
  if (typeof fromMatter === "string") {
    const date = fromMatter.slice(0, 10);
    if (isIsoDate(date)) {
      return date;
    }
  }
  return null;
}

function tagsOf(value: FrontMatterValue | undefined): string[] {
  if (value === undefined) {
    return [];
  }
  const raw = Array.isArray(value) ? value : value.split(TAG_SEPARATORS);
  return raw
    .map((tag) => tag.replace(LEADING_HASH, "").trim())
    .filter((tag) => tag.length > 0);
}

function moodOf(value: FrontMatterValue | undefined): Mood | null {
  if (typeof value !== "string") {
    return null;
  }
  const mood = Number(value);
  return isMood(mood) ? mood : null;
}

function hourOf(data: Record<string, FrontMatterValue>): number | null {
  const direct = data.written_hour ?? data.writtenHour ?? data.hour;
  if (typeof direct === "string" && HOUR_ONLY.test(direct)) {
    const hour = Number(direct);
    return hour >= 0 && hour < HOURS_IN_DAY ? hour : null;
  }
  const created = data.created ?? data.time;
  if (typeof created === "string") {
    const match = ISO_HOUR.exec(created) ?? CLOCK_HOUR.exec(created);
    if (match) {
      const hour = Number(match[1]);
      return hour >= 0 && hour < HOURS_IN_DAY ? hour : null;
    }
  }
  return null;
}

function dirnameOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "" : path.slice(0, slash);
}

/** Resolves `../media/x.jpg` against the page's folder, the way a Markdown viewer would. */
export function resolveRelative(from: string, target: string): string {
  const parts = dirnameOf(from).split("/").filter(Boolean);
  for (const segment of decodeURI(target).replace(/\\/g, "/").split("/")) {
    if (segment === "..") {
      parts.pop();
    } else if (segment !== "." && segment.length > 0) {
      parts.push(segment);
    }
  }
  return parts.join("/");
}

interface Lookup {
  byBasename: Map<string, ImportFile[]>;
  byPath: Map<string, ImportFile>;
}

function lookupFor(source: ImportSource): Lookup {
  const byPath = new Map<string, ImportFile>();
  const byBasename = new Map<string, ImportFile[]>();
  for (const file of source.files) {
    byPath.set(file.path, file);
    const name = basenameOf(file.path).toLowerCase();
    byBasename.set(name, [...(byBasename.get(name) ?? []), file]);
  }
  return { byBasename, byPath };
}

function findFile(
  lookup: Lookup,
  pagePath: string,
  target: string
): ImportFile | null {
  if (HAS_SCHEME.test(target)) {
    return null;
  }
  const exact =
    lookup.byPath.get(resolveRelative(pagePath, target)) ??
    lookup.byPath.get(decodeURI(target).replace(LEADING_DOT_SLASH, ""));
  if (exact) {
    return exact;
  }
  const candidates = lookup.byBasename.get(
    basenameOf(decodeURI(target)).toLowerCase()
  );
  return candidates?.length === 1 ? (candidates[0] ?? null) : null;
}

interface Extracted {
  body: string;
  media: PlannedMedia[];
}

/** Takes the linked clips out of the text and lines them up to be attached. */
export function extractMedia(
  body: string,
  pagePath: string,
  lookup: Lookup,
  skipped: SkippedFile[]
): Extracted {
  const media: PlannedMedia[] = [];
  const seen = new Set<string>();
  const take = (
    whole: string,
    target: string,
    caption: string | undefined
  ): string => {
    const file = findFile(lookup, pagePath, target);
    if (!file) {
      return whole;
    }
    const contentType = contentTypeForExtension(extensionOf(file.path));
    if (!contentType) {
      if (!seen.has(file.path)) {
        seen.add(file.path);
        skipped.push({
          path: file.path,
          reason: `The shelf does not keep .${extensionOf(file.path)} files yet; the link was left in the page.`,
        });
      }
      return whole;
    }
    if (seen.has(file.path)) {
      return "";
    }
    seen.add(file.path);
    const trimmed = caption?.trim();
    media.push({
      caption: trimmed && trimmed.length > 0 ? trimmed : undefined,
      contentType,
      file,
      source: `md:${file.path}`,
    });
    return "";
  };
  const stripped = body
    .replace(
      MEDIA_LINK,
      (
        whole,
        wikiTarget?: string,
        wikiCaption?: string,
        caption?: string,
        target?: string
      ) =>
        take(
          whole,
          wikiTarget ?? target ?? "",
          wikiTarget ? wikiCaption : caption
        )
    )
    .split("\n")
    .map((line) => (line.trim().length === 0 ? "" : line.trimEnd()))
    .join("\n")
    .replace(BLANK_LINES, "\n\n")
    .trim();
  return { body: stripped, media };
}

async function readJson<T>(
  source: ImportSource,
  path: string,
  skipped: SkippedFile[]
): Promise<T | null> {
  const file = source.files.find((f) => f.path === path);
  if (!file) {
    return null;
  }
  try {
    return JSON.parse(await file.text()) as T;
  } catch {
    skipped.push({ path, reason: "Not valid JSON." });
    return null;
  }
}

function volumesOf(raw: unknown): VolumeMetaExport[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const volumes: VolumeMetaExport[] = [];
  for (const item of raw) {
    if (item === null || typeof item !== "object") {
      continue;
    }
    const record = item as Record<string, unknown>;
    if (typeof record.periodKey !== "string") {
      continue;
    }
    volumes.push({
      color: typeof record.color === "string" ? record.color : null,
      periodKey: record.periodKey,
      subtitle: typeof record.subtitle === "string" ? record.subtitle : null,
      title: typeof record.title === "string" ? record.title : null,
    });
  }
  return volumes;
}

function settingsOf(raw: unknown): JournalSettings | undefined {
  if (raw === null || typeof raw !== "object") {
    return;
  }
  const record = raw as Record<string, unknown>;
  if (
    !(isVolumePeriod(record.volumePeriod) && isShelfOrder(record.shelfOrder))
  ) {
    return;
  }
  return { shelfOrder: record.shelfOrder, volumePeriod: record.volumePeriod };
}

export async function planMarkdown(source: ImportSource): Promise<ImportPlan> {
  const skipped: SkippedFile[] = [];
  const lookup = lookupFor(source);
  const pages: PlannedPage[] = [];
  for (const file of markdownFiles(source)) {
    // biome-ignore lint/performance/noAwaitInLoops: pages are read one after another
    const text = await file.text();
    const { body: rest, data } = parseFrontMatter(text);
    const date = dateOf(file.path, data);
    if (!date) {
      skipped.push({
        path: file.path,
        reason: "No date in the file name or the front matter.",
      });
      continue;
    }
    const heading = splitLeadingHeading(rest);
    const title =
      typeof data.title === "string" && data.title.length > 0
        ? data.title
        : heading.title;
    const bodyText =
      typeof data.title === "string" && data.title.length > 0
        ? rest.trim()
        : heading.body;
    const { body, media } = extractMedia(bodyText, file.path, lookup, skipped);
    pages.push({
      body,
      date,
      media,
      mood: moodOf(data.mood),
      source: `md:${file.path}`,
      tags: tagsOf(data.tags ?? data.tag),
      title,
      writtenHour: hourOf(data),
    });
  }
  const shelf = isShelfExport(source);
  const volumes = shelf
    ? volumesOf(await readJson(source, VOLUMES_PATH, skipped))
    : [];
  const settings = shelf
    ? settingsOf(await readJson(source, SETTINGS_PATH, skipped))
    : undefined;
  return {
    dialect: shelf ? "shelf" : "markdown",
    pages,
    settings,
    skipped,
    volumes,
  };
}
