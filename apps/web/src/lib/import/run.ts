// Runs an import end to end in the browser: works out what was dropped,
// sends the pages to the shelf in batches, then streams each page's photos
// and clips to the media route one at a time. Nothing here parses files;
// the dialects do that and hand back a plan.

import {
  IMPORT_BATCH_MAX,
  type ImportPageResult,
  mediaKindFor,
} from "@repo/mongo/shared";
import { track } from "#/lib/analytics";
import { posterFrameFor, UploadError, uploadMedia } from "#/lib/media-upload";
import {
  importPagesFn,
  setVolumeMetaFn,
  updateSettingsFn,
} from "#/server/journal";
import { planImport } from "./detect";
import {
  type Dialect,
  fitPage,
  type ImportPlan,
  type PlannedMedia,
  type PlannedPage,
  type SkippedFile,
  sortPages,
} from "./plan";
import type { ImportSource } from "./source";

export type ImportPhase = "reading" | "pages" | "media" | "finishing" | "done";

export interface ImportProgress {
  done: number;
  phase: ImportPhase;
  total: number;
}

export interface ImportFailure {
  what: string;
  why: string;
}

export interface ImportReport {
  dialect: Dialect;
  media: { attached: number; failed: number; skipped: number };
  pages: { created: number; merged: number; skipped: number; total: number };
  skipped: SkippedFile[];
  volumes: number;
  warnings: string[];
}

export interface ImportOptions {
  /** False when the deployment has no media bucket: clips are counted, not sent. */
  mediaEnabled: boolean;
  onProgress: (progress: ImportProgress) => void;
  signal?: AbortSignal;
}

const MEDIA_CONCURRENCY = 3;

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    throw new Error("The import was stopped.");
  }
}

async function sendPages(
  pages: PlannedPage[],
  warnings: string[],
  options: ImportOptions
): Promise<Map<string, ImportPageResult>> {
  const results = new Map<string, ImportPageResult>();
  let done = 0;
  const report = () =>
    options.onProgress({ done, phase: "pages", total: pages.length });
  report();
  for (let start = 0; start < pages.length; start += IMPORT_BATCH_MAX) {
    throwIfAborted(options.signal);
    const batch = pages.slice(start, start + IMPORT_BATCH_MAX);
    // biome-ignore lint/performance/noAwaitInLoops: batches go in order so same-day pages merge in sequence
    const sent = await sendBatch(batch, warnings);
    for (const [index, result] of sent.entries()) {
      const page = batch[index];
      if (page && result) {
        results.set(page.source, result);
      }
    }
    done += batch.length;
    report();
  }
  return results;
}

function toInput(page: PlannedPage) {
  return {
    body: page.body,
    date: page.date,
    mood: page.mood,
    source: page.source,
    tags: page.tags,
    title: page.title,
    writtenHour: page.writtenHour,
  };
}

/** A batch that fails is retried a page at a time, so one bad page costs one page. */
async function sendBatch(
  batch: PlannedPage[],
  warnings: string[]
): Promise<(ImportPageResult | null)[]> {
  try {
    return await importPagesFn({ data: { pages: batch.map(toInput) } });
  } catch {
    const results: (ImportPageResult | null)[] = [];
    for (const page of batch) {
      try {
        // biome-ignore lint/performance/noAwaitInLoops: the retry is deliberately one page at a time
        const [result] = await importPagesFn({
          data: { pages: [toInput(page)] },
        });
        results.push(result ?? null);
      } catch (error) {
        warnings.push(
          `${page.date} could not be written: ${error instanceof Error ? error.message : "unknown error"}`
        );
        results.push(null);
      }
    }
    return results;
  }
}

interface MediaJob {
  entryId: string;
  media: PlannedMedia;
  page: PlannedPage;
}

/** A refusal for want of room: the rest of the clips would be refused too. */
function isQuotaRefusal(error: unknown): error is UploadError {
  return error instanceof UploadError && error.code === "quota";
}

async function attachOne(job: MediaJob, warnings: string[]): Promise<boolean> {
  try {
    const file = await job.media.file.blob();
    const typed =
      file.type === job.media.contentType
        ? file
        : new Blob([file], { type: job.media.contentType });
    const result = await uploadMedia({
      caption: job.media.caption,
      entryId: job.entryId,
      file: typed,
      filename: job.media.file.path,
      onProgress: () => undefined,
      source: job.media.source,
    });
    if (
      mediaKindFor(result.media.contentType) === "video" &&
      !result.media.posterKey
    ) {
      const poster = await posterFrameFor(typed);
      if (poster) {
        await uploadMedia({
          entryId: job.entryId,
          file: poster,
          filename: "poster.jpg",
          onProgress: () => undefined,
          posterFor: result.media.id,
        });
      }
    }
    return true;
  } catch (error) {
    if (isQuotaRefusal(error)) {
      throw error;
    }
    warnings.push(
      `${job.media.file.path} (${job.page.date}) was not attached: ${error instanceof Error ? error.message : "unknown error"}`
    );
    return false;
  }
}

/**
 * Pages upload side by side, but one page's clips go one after another, so
 * they land on the page in the order they had in the text.
 */
async function attachMedia(
  jobs: MediaJob[],
  warnings: string[],
  options: ImportOptions
): Promise<{ attached: number; failed: number }> {
  let attached = 0;
  let failed = 0;
  let quota: string | null = null;
  const byPage = new Map<string, MediaJob[]>();
  for (const job of jobs) {
    byPage.set(job.entryId, [...(byPage.get(job.entryId) ?? []), job]);
  }
  const queue = [...byPage.values()];
  const report = () =>
    options.onProgress({
      done: attached + failed,
      phase: "media",
      total: jobs.length,
    });
  report();
  // A page's clips are attached one after another; the first quota refusal
  // stops the page, and the flag stops every worker from starting another.
  const attachPage = async (group: MediaJob[]) => {
    for (const job of group) {
      if (quota) {
        return;
      }
      // biome-ignore lint/performance/noAwaitInLoops: a page's clips are attached in order on purpose
      const outcome = await attachOne(job, warnings).catch((error: unknown) => {
        if (isQuotaRefusal(error)) {
          quota = error.message;
          track("quota_hit", { where: "import" });
          return null;
        }
        throw error;
      });
      if (outcome === null) {
        return;
      }
      if (outcome) {
        attached += 1;
      } else {
        failed += 1;
      }
      report();
    }
  };
  const worker = async () => {
    for (let group = queue.shift(); group && !quota; group = queue.shift()) {
      throwIfAborted(options.signal);
      // biome-ignore lint/performance/noAwaitInLoops: each worker drains the queue one page at a time
      await attachPage(group);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(MEDIA_CONCURRENCY, queue.length) }, worker)
  );
  if (quota) {
    // Once the shelf is full, every clip after that one would be refused too.
    failed = jobs.length - attached;
    warnings.push(`${quota} The photos and clips after that were left behind.`);
  }
  return { attached, failed };
}

interface Gathered {
  counts: ImportReport["pages"];
  jobs: MediaJob[];
  mediaSkipped: number;
}

/** Tallies what the server said about each page and lines up the clips still to attach. */
function gather(
  pages: PlannedPage[],
  results: Map<string, ImportPageResult>,
  mediaEnabled: boolean
): Gathered {
  const counts = { created: 0, merged: 0, skipped: 0, total: pages.length };
  const jobs: MediaJob[] = [];
  let mediaSkipped = 0;
  for (const page of pages) {
    const result = results.get(page.source);
    if (!result) {
      continue;
    }
    counts[result.status] += 1;
    for (const media of page.media) {
      if (mediaEnabled && !result.mediaSources.includes(media.source)) {
        jobs.push({ entryId: result.id, media, page });
      } else {
        mediaSkipped += 1;
      }
    }
  }
  return { counts, jobs, mediaSkipped };
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : "unknown error";
}

/** Names the volumes and applies the settings an export of our own carried. */
async function finish(
  plan: ImportPlan,
  warnings: string[],
  options: ImportOptions
): Promise<number> {
  options.onProgress({
    done: 0,
    phase: "finishing",
    total: plan.volumes.length + 1,
  });
  let volumes = 0;
  for (const volume of plan.volumes) {
    try {
      // biome-ignore lint/performance/noAwaitInLoops: a handful of named volumes
      await setVolumeMetaFn({
        data: {
          color: volume.color,
          periodKey: volume.periodKey,
          subtitle: volume.subtitle,
          title: volume.title,
        },
      });
      volumes += 1;
    } catch (error) {
      warnings.push(
        `The volume ${volume.periodKey} could not be named: ${describe(error)}`
      );
    }
  }
  if (plan.settings) {
    try {
      await updateSettingsFn({ data: plan.settings });
    } catch (error) {
      warnings.push(`The settings were not applied: ${describe(error)}`);
    }
  }
  return volumes;
}

/** Brings a whole journal over. Resolves to what happened; throws only when nothing could start. */
export async function runImport(
  source: ImportSource,
  options: ImportOptions
): Promise<ImportReport> {
  options.onProgress({ done: 0, phase: "reading", total: 0 });
  const started = Date.now();
  track("import_started", { files: source.files.length, kind: source.kind });
  const plan = await planImport(source);
  const warnings: string[] = [];
  const pages = sortPages(plan.pages).map((page) =>
    fitPage(page, (what) => warnings.push(what))
  );
  const results = await sendPages(pages, warnings, options);
  const { counts, jobs, mediaSkipped } = gather(
    pages,
    results,
    options.mediaEnabled
  );
  if (!options.mediaEnabled && mediaSkipped > 0) {
    warnings.push(
      "Media is not enabled on this deployment, so the photos and clips were left behind."
    );
  }
  const { attached, failed } = await attachMedia(jobs, warnings, options);
  const volumes = await finish(plan, warnings, options);
  options.onProgress({ done: 1, phase: "done", total: 1 });
  track("import_finished", {
    dialect: plan.dialect,
    media_attached: attached,
    media_failed: failed,
    ms: Date.now() - started,
    pages_created: counts.created,
    pages_merged: counts.merged,
    pages_skipped: counts.skipped,
  });
  return {
    dialect: plan.dialect,
    media: { attached, failed, skipped: mediaSkipped },
    pages: counts,
    skipped: plan.skipped,
    volumes,
    warnings,
  };
}
