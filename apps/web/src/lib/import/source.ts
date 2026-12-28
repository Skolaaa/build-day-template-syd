// What an import works from: a flat list of files with paths, whether they
// came out of a zip, a folder the reader picked, or a handful of loose
// files. Each file's bytes are read only when asked for.

import { readZip } from "./zip-read";

export interface ImportFile {
  blob: () => Promise<Blob>;
  /** Path within whatever was dropped, forward slashes, no leading slash. */
  path: string;
  size: number;
  text: () => Promise<string>;
}

export interface ImportSource {
  files: ImportFile[];
  /** How it arrived, for the report. */
  kind: "zip" | "folder" | "files";
  name: string;
}

const ZIP_TYPES = new Set(["application/zip", "application/x-zip-compressed"]);
const BACKSLASHES = /\\/g;
const LEADING_SLASHES = /^\/+/;

export function isZipFile(file: File): boolean {
  return ZIP_TYPES.has(file.type) || file.name.toLowerCase().endsWith(".zip");
}

function normalizePath(path: string): string {
  return path.replace(BACKSLASHES, "/").replace(LEADING_SLASHES, "");
}

/** Strips a single top-level folder when every path shares it, as zips often do. */
export function stripCommonRoot(paths: string[]): (path: string) => string {
  const roots = new Set(paths.map((path) => path.split("/")[0] ?? ""));
  if (roots.size !== 1 || paths.every((path) => !path.includes("/"))) {
    return (path) => path;
  }
  const [root] = roots;
  return (path) => path.slice((root?.length ?? 0) + 1);
}

function fromFile(file: File, path: string): ImportFile {
  return {
    blob: () => Promise.resolve(file),
    path,
    size: file.size,
    text: () => file.text(),
  };
}

/** A file as it was picked or dropped, with the path it had where it came from. */
export interface PickedFile {
  file: File;
  path: string;
}

/** Files from a file input; a folder input gives each one its path within the folder. */
export function pickedFromList(list: FileList | File[]): PickedFile[] {
  return [...list].map((file) => ({
    file,
    path: file.webkitRelativePath || file.name,
  }));
}

interface EntryLike {
  createReader?: () => {
    readEntries: (
      ok: (entries: EntryLike[]) => void,
      fail: (error: unknown) => void
    ) => void;
  };
  file?: (ok: (file: File) => void, fail: (error: unknown) => void) => void;
  fullPath: string;
  isDirectory: boolean;
  isFile: boolean;
}

async function walkEntry(entry: EntryLike, into: PickedFile[]): Promise<void> {
  if (entry.isFile && entry.file) {
    const file = await new Promise<File>((ok, fail) => entry.file?.(ok, fail));
    into.push({ file, path: entry.fullPath });
    return;
  }
  if (!(entry.isDirectory && entry.createReader)) {
    return;
  }
  const reader = entry.createReader();
  // A directory reader hands back entries in runs; an empty run is the end.
  for (;;) {
    // biome-ignore lint/performance/noAwaitInLoops: the reader must be drained in order
    const batch = await new Promise<EntryLike[]>((ok, fail) =>
      reader.readEntries(ok, fail)
    );
    if (batch.length === 0) {
      break;
    }
    for (const child of batch) {
      // biome-ignore lint/performance/noAwaitInLoops: children are walked in order
      await walkEntry(child, into);
    }
  }
}

/** Files from a drop, folders walked, so a whole vault can be dragged in. */
export async function pickedFromDataTransfer(
  transfer: DataTransfer
): Promise<PickedFile[]> {
  const picked: PickedFile[] = [];
  const entries = [...transfer.items]
    .map((item) =>
      "webkitGetAsEntry" in item
        ? (item.webkitGetAsEntry() as EntryLike | null)
        : null
    )
    .filter((entry): entry is EntryLike => entry !== null);
  if (entries.length === 0) {
    return pickedFromList(transfer.files);
  }
  for (const entry of entries) {
    // biome-ignore lint/performance/noAwaitInLoops: entries are walked in order
    await walkEntry(entry, picked);
  }
  return picked;
}

/** Turns whatever was picked or dropped into one source, opening a zip if that is what it is. */
export async function openSource(picked: PickedFile[]): Promise<ImportSource> {
  const [only] = picked;
  if (picked.length === 1 && only && isZipFile(only.file)) {
    const entries = await readZip(only.file);
    const strip = stripCommonRoot(entries.map((entry) => entry.path));
    return {
      files: entries.map((entry) => ({
        blob: entry.blob,
        path: strip(normalizePath(entry.path)),
        size: entry.size,
        text: async () => await (await entry.blob()).text(),
      })),
      kind: "zip",
      name: only.file.name,
    };
  }
  const withPaths = picked.map(({ file, path }) => ({
    file,
    path: normalizePath(path),
  }));
  const strip = stripCommonRoot(withPaths.map((item) => item.path));
  const folder = withPaths.some((item) => item.path.includes("/"));
  return {
    files: withPaths.map(({ file, path }) => fromFile(file, strip(path))),
    kind: folder ? "folder" : "files",
    name: folder
      ? (withPaths[0]?.path.split("/")[0] ?? "folder")
      : `${picked.length} files`,
  };
}

export function extensionOf(path: string): string {
  const name = path.split("/").pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot + 1).toLowerCase();
}

export function basenameOf(path: string): string {
  return path.split("/").pop() ?? path;
}
