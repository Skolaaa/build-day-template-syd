// Builds the export in the browser: every page as a Markdown file with its
// front matter, every photo and clip fetched from the media route and put
// beside it, and two small JSON files for the named volumes and the
// settings. The same zip, dropped on the import page, puts the shelf back.

import {
  type Entry,
  type JournalSettings,
  mediaUrl,
  type VolumeMetaExport,
} from "@repo/mongo/shared";
import { track } from "#/lib/analytics";
import { exportMetaFn, exportPagesFn } from "#/server/journal";
import {
  EXPORT_FORMAT_VERSION,
  mediaPath,
  pageMarkdown,
  pagePath,
} from "./format";
import { memorySink, ZipWriter } from "./zip-write";

export interface ExportProgress {
  done: number;
  phase: "pages" | "media" | "done";
  total: number;
}

export interface ExportOptions {
  /** Leave the photos and clips out; the pages still list them. */
  mediaEnabled: boolean;
  onProgress: (progress: ExportProgress) => void;
  signal?: AbortSignal;
}

export interface ExportReport {
  bytes: number;
  filename: string;
  media: number;
  mediaFailed: string[];
  pages: number;
}

async function fetchAllPages(
  onProgress: ExportOptions["onProgress"],
  signal: AbortSignal | undefined
): Promise<Entry[]> {
  const pages: Entry[] = [];
  let after: string | null = null;
  do {
    if (signal?.aborted) {
      throw new Error("The export was stopped.");
    }
    // biome-ignore lint/performance/noAwaitInLoops: pages are fetched a run at a time, oldest first
    const batch: { next: string | null; pages: Entry[] } = await exportPagesFn({
      data: { after },
    });
    pages.push(...batch.pages);
    after = batch.next;
    onProgress({ done: pages.length, phase: "pages", total: pages.length });
  } while (after);
  return pages;
}

interface Sink {
  finish: (filename: string) => Promise<void>;
  stream: WritableStream<Uint8Array>;
}

interface SaveFilePickerWindow {
  showSaveFilePicker?: (options: {
    suggestedName: string;
    types: { accept: Record<string, string[]>; description: string }[];
  }) => Promise<{ createWritable: () => Promise<WritableStream<Uint8Array>> }>;
}

/** Streams to disk where the browser allows it; otherwise builds in memory and downloads. */
async function openSink(filename: string): Promise<Sink> {
  const picker = (window as unknown as SaveFilePickerWindow).showSaveFilePicker;
  if (picker) {
    try {
      const handle = await picker({
        suggestedName: filename,
        types: [
          {
            accept: { "application/zip": [".zip"] },
            description: "Zip archive",
          },
        ],
      });
      const stream = await handle.createWritable();
      return { finish: () => Promise.resolve(), stream };
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new Error("The export was cancelled.", { cause: error });
      }
      // Fall through to the in-memory sink.
    }
  }
  const memory = memorySink();
  return {
    finish: (name) => {
      const url = URL.createObjectURL(memory.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      return Promise.resolve();
    },
    stream: memory.stream,
  };
}

function manifest(
  pages: number,
  media: number,
  settings: JournalSettings,
  volumes: VolumeMetaExport[]
): string {
  return JSON.stringify(
    {
      app: "life-on-a-shelf",
      exportedAt: new Date().toISOString(),
      media,
      pages,
      settings,
      version: EXPORT_FORMAT_VERSION,
      volumes: volumes.length,
    },
    null,
    2
  );
}

export async function runExport(options: ExportOptions): Promise<ExportReport> {
  const today = new Date().toISOString().slice(0, 10);
  const filename = `life-on-a-shelf-${today}.zip`;
  // Ask for the file first: the picker must open from the click that started this.
  const sink = await openSink(filename);
  const zip = new ZipWriter(sink.stream);
  const meta = await exportMetaFn();
  track("export_started", {
    media: meta.mediaCount,
    media_enabled: options.mediaEnabled,
    pages: meta.pageCount,
  });
  const pages = await fetchAllPages(options.onProgress, options.signal);
  const mediaFailed: string[] = [];
  let mediaCount = 0;
  const mediaTotal = pages.reduce((sum, page) => sum + page.media.length, 0);
  let bytes = 0;

  for (const page of pages) {
    const markdown = pageMarkdown(page);
    bytes += markdown.length;
    // biome-ignore lint/performance/noAwaitInLoops: the zip is written in order
    await zip.add(pagePath(page.date), markdown);
  }
  for (const page of pages) {
    for (const media of page.media) {
      if (options.signal?.aborted) {
        throw new Error("The export was stopped.");
      }
      if (!options.mediaEnabled) {
        mediaFailed.push(mediaPath(page.date, media));
        continue;
      }
      try {
        // biome-ignore lint/performance/noAwaitInLoops: clips stream into the zip one at a time
        const response = await fetch(mediaUrl(media.key));
        if (!response.ok) {
          throw new Error(`The clip could not be read (${response.status}).`);
        }
        await zip.add(mediaPath(page.date, media), await response.blob());
        bytes += media.bytes;
        mediaCount += 1;
      } catch {
        mediaFailed.push(mediaPath(page.date, media));
      }
      options.onProgress({
        done: mediaCount + mediaFailed.length,
        phase: "media",
        total: mediaTotal,
      });
    }
  }
  await zip.add("volumes.json", JSON.stringify(meta.volumes, null, 2));
  await zip.add("settings.json", JSON.stringify(meta.settings, null, 2));
  await zip.add(
    "manifest.json",
    manifest(pages.length, mediaCount, meta.settings, meta.volumes)
  );
  await zip.close();
  await sink.finish(filename);
  options.onProgress({ done: 1, phase: "done", total: 1 });
  return {
    bytes,
    filename,
    media: mediaCount,
    mediaFailed,
    pages: pages.length,
  };
}
