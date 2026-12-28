// Reads a zip straight from a File without a library: the central directory
// at the end says where every entry is, each entry is sliced out on demand,
// and the browser's own DecompressionStream inflates it. A Day One export
// with a few hundred photos is read this way without ever holding more than
// one photo in memory.

const EOCD_SIGNATURE = 0x06_05_4b_50;
const CENTRAL_SIGNATURE = 0x02_01_4b_50;
const LOCAL_SIGNATURE = 0x04_03_4b_50;
const EOCD_MIN_LENGTH = 22;
const COMMENT_MAX_LENGTH = 0xff_ff;
const CENTRAL_HEADER_LENGTH = 46;
const LOCAL_HEADER_LENGTH = 30;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;
const FLAG_UTF8 = 0x8_00;
const ZIP64_MARKER = 0xff_ff_ff_ff;

export interface ZipEntry {
  /** The entry's bytes, inflated. */
  blob: () => Promise<Blob>;
  /** The path inside the archive, forward slashes. */
  path: string;
  /** Uncompressed size in bytes. */
  size: number;
}

/** The entries of a zip file, directories left out. */
export async function readZip(file: Blob): Promise<ZipEntry[]> {
  const tail = await slice(
    file,
    Math.max(0, file.size - EOCD_MIN_LENGTH - COMMENT_MAX_LENGTH),
    file.size
  );
  const eocdOffset = findEocd(tail);
  if (eocdOffset === -1) {
    throw new Error("This is not a zip file, or it is damaged.");
  }
  const eocd = new DataView(tail.buffer, tail.byteOffset + eocdOffset);
  const count = eocd.getUint16(10, true);
  const directorySize = eocd.getUint32(12, true);
  const directoryOffset = eocd.getUint32(16, true);
  if (
    count === 0xff_ff ||
    directoryOffset === ZIP64_MARKER ||
    directorySize === ZIP64_MARKER
  ) {
    throw new Error(
      "This zip is larger than 4 GB. Export a year at a time instead, and bring each over on its own."
    );
  }
  const directory = await slice(
    file,
    directoryOffset,
    directoryOffset + directorySize
  );
  const entries: ZipEntry[] = [];
  let position = 0;
  const decoder = new TextDecoder();
  const legacyDecoder = legacyNameDecoder();
  for (let index = 0; index < count; index += 1) {
    const view = new DataView(
      directory.buffer,
      directory.byteOffset + position
    );
    if (view.getUint32(0, true) !== CENTRAL_SIGNATURE) {
      throw new Error("The zip's directory is damaged.");
    }
    const flags = view.getUint16(8, true);
    const method = view.getUint16(10, true);
    const compressedSize = view.getUint32(20, true);
    const size = view.getUint32(24, true);
    const nameLength = view.getUint16(28, true);
    const extraLength = view.getUint16(30, true);
    const commentLength = view.getUint16(32, true);
    const localOffset = view.getUint32(42, true);
    const nameBytes = directory.subarray(
      position + CENTRAL_HEADER_LENGTH,
      position + CENTRAL_HEADER_LENGTH + nameLength
    );
    // biome-ignore lint/suspicious/noBitwiseOperators: the zip flag word is a bit field
    const utf8 = (flags & FLAG_UTF8) !== 0;
    const path = (utf8 ? decoder : legacyDecoder).decode(nameBytes);
    position +=
      CENTRAL_HEADER_LENGTH + nameLength + extraLength + commentLength;
    if (path.endsWith("/")) {
      continue;
    }
    if (size === ZIP64_MARKER || localOffset === ZIP64_MARKER) {
      throw new Error("This zip uses Zip64 and is too large to read here.");
    }
    entries.push({
      blob: () => entryBlob(file, localOffset, compressedSize, method),
      path,
      size,
    });
  }
  return entries;
}

/**
 * Names without the UTF-8 flag are in the zipper's local code page, which
 * browsers cannot decode exactly. Most such names are plain ASCII; the
 * Western code page gets the rest close enough to match a file by.
 */
function legacyNameDecoder(): TextDecoder {
  try {
    return new TextDecoder("windows-1252");
  } catch {
    return new TextDecoder();
  }
}

function findEocd(tail: Uint8Array): number {
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  for (let offset = tail.length - EOCD_MIN_LENGTH; offset >= 0; offset -= 1) {
    if (view.getUint32(offset, true) === EOCD_SIGNATURE) {
      return offset;
    }
  }
  return -1;
}

async function slice(
  file: Blob,
  start: number,
  end: number
): Promise<Uint8Array> {
  return new Uint8Array(await file.slice(start, end).arrayBuffer());
}

async function entryBlob(
  file: Blob,
  localOffset: number,
  compressedSize: number,
  method: number
): Promise<Blob> {
  const header = await slice(
    file,
    localOffset,
    localOffset + LOCAL_HEADER_LENGTH
  );
  const view = new DataView(header.buffer, header.byteOffset);
  if (view.getUint32(0, true) !== LOCAL_SIGNATURE) {
    throw new Error("A file inside the zip is damaged.");
  }
  const nameLength = view.getUint16(26, true);
  const extraLength = view.getUint16(28, true);
  const start = localOffset + LOCAL_HEADER_LENGTH + nameLength + extraLength;
  const compressed = file.slice(start, start + compressedSize);
  if (method === METHOD_STORE) {
    return compressed;
  }
  if (method !== METHOD_DEFLATE) {
    throw new Error(
      "A file inside the zip uses a compression this reader does not know."
    );
  }
  const inflated = compressed
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"));
  return await new Response(inflated).blob();
}
