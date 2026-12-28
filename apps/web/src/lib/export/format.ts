// The shape of an export: where a page and its clips go in the zip, and
// the Markdown a page is written as. The import reads the same shape back.

import {
  type Entry,
  MEDIA_CONTENT_TYPES,
  type MediaRef,
} from "@repo/mongo/shared";
import { serializeFrontMatter } from "#/lib/frontmatter";

export const EXPORT_FORMAT_VERSION = 1;

/** `pages/2024/2024-03-01.md`. */
export function pagePath(date: string): string {
  return `pages/${date.slice(0, 4)}/${date}.md`;
}

/** `media/2024-03-01/<uuid>.jpg`, from the key's own file name. */
export function mediaPath(date: string, media: MediaRef): string {
  const file =
    media.key.split("/").pop() ??
    `${media.id}.${MEDIA_CONTENT_TYPES[media.contentType]}`;
  return `media/${date}/${file}`;
}

/** The Markdown file for one page, media linked at the foot so any viewer shows them. */
export function pageMarkdown(entry: Entry): string {
  const matter = serializeFrontMatter({
    created: entry.createdAt,
    date: entry.date,
    mood: entry.mood,
    tags: entry.tags,
    title: entry.title.length > 0 ? entry.title : undefined,
    updated: entry.updatedAt,
  });
  const links = entry.media.map((media) => {
    const relative = `../../${mediaPath(entry.date, media)}`;
    return `![${(media.caption ?? "").replace(/[[\]]/g, "")}](${encodeURI(relative)})`;
  });
  const body = entry.body.trimEnd();
  const parts = [matter, body];
  if (links.length > 0) {
    parts.push(body.length > 0 ? `\n\n${links.join("\n")}` : links.join("\n"));
  }
  return `${parts.join("")}\n`;
}
