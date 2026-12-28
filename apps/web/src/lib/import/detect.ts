// Which journal was dropped. Kept apart from the runner so the dialects can
// be tested without the server functions the runner calls.

import { isDayOne, planDayOne } from "./dayone";
import { isMarkdownFolder, planMarkdown } from "./markdown";
import type { ImportPlan } from "./plan";
import type { ImportSource } from "./source";

export class NothingToImportError extends Error {
  constructor() {
    super(
      "Nothing in there looked like a journal. Drop a Day One export (.zip), a folder of Markdown pages, or an export from this shelf."
    );
    this.name = "NothingToImportError";
  }
}

/** Reads the dropped files far enough to say what they are and what is in them. */
export async function planImport(source: ImportSource): Promise<ImportPlan> {
  if (await isDayOne(source)) {
    return await planDayOne(source);
  }
  if (isMarkdownFolder(source)) {
    return await planMarkdown(source);
  }
  throw new NothingToImportError();
}
