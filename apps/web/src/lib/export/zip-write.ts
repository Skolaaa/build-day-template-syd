// Writes a zip as a stream, so an export of any size goes to disk as it is
// built rather than being held in memory. Files are stored uncompressed:
// the photos and clips already are, and the pages are small. Sizes and
// checksums follow each file in a data descriptor, which is what lets the
// archive be written in one pass.

const LOCAL_SIGNATURE = 0x04_03_4b_50;
const DESCRIPTOR_SIGNATURE = 0x08_07_4b_50;
const CENTRAL_SIGNATURE = 0x02_01_4b_50;
const EOCD_SIGNATURE = 0x06_05_4b_50;
/** Version 2.0: data descriptors and nothing fancier. */
const VERSION = 20;
const FLAG_DESCRIPTOR_UTF8 = 0x08_08;
const METHOD_STORE = 0;
const LOCAL_HEADER_LENGTH = 30;
const DESCRIPTOR_LENGTH = 16;
const CENTRAL_HEADER_LENGTH = 46;
const EOCD_LENGTH = 22;
const UINT32_MAX = 0xff_ff_ff_ff;
const UINT16_MAX = 0xff_ff;

const CRC_POLYNOMIAL = 0xed_b8_83_20;

function crcStep(c: number): number {
  // biome-ignore lint/suspicious/noBitwiseOperators: CRC-32 is defined bitwise
  return (c & 1 ? CRC_POLYNOMIAL ^ (c >>> 1) : c >>> 1) >>> 0;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = crcStep(c);
    }
    table[n] = c;
  }
  return table;
})();

/** Continues a CRC-32 over `bytes`; start from 0 and pass the result along. */
export function crc32(bytes: Uint8Array, previous = 0): number {
  // biome-ignore lint/suspicious/noBitwiseOperators: CRC-32 is defined bitwise
  let crc = previous ^ 0xff_ff_ff_ff;
  for (const byte of bytes) {
    // biome-ignore lint/suspicious/noBitwiseOperators: CRC-32 is defined bitwise
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8);
  }
  // biome-ignore lint/suspicious/noBitwiseOperators: CRC-32 is defined bitwise
  return (crc ^ 0xff_ff_ff_ff) >>> 0;
}

interface Record {
  crc: number;
  dosDate: number;
  dosTime: number;
  name: Uint8Array;
  offset: number;
  size: number;
}

const DOS_EPOCH_YEAR = 1980;
const DOS_YEAR_UNIT = 512;
const DOS_MONTH_UNIT = 32;
const DOS_HOUR_UNIT = 2048;
const DOS_MINUTE_UNIT = 32;

/** MS-DOS packs a date into 16 bits: 7 for the year since 1980, 4 for the month, 5 for the day. */
function dosDateTime(date: Date): { dosDate: number; dosTime: number } {
  const year = Math.max(DOS_EPOCH_YEAR, date.getFullYear());
  return {
    dosDate:
      (year - DOS_EPOCH_YEAR) * DOS_YEAR_UNIT +
      (date.getMonth() + 1) * DOS_MONTH_UNIT +
      date.getDate(),
    dosTime:
      date.getHours() * DOS_HOUR_UNIT +
      date.getMinutes() * DOS_MINUTE_UNIT +
      Math.floor(date.getSeconds() / 2),
  };
}

/**
 * Builds a zip into `sink` one file at a time. Call `add` for each file
 * (its bytes can arrive as a stream), then `close` to write the directory.
 */
export class ZipWriter {
  private readonly records: Record[] = [];
  private offset = 0;
  private readonly encoder = new TextEncoder();
  private readonly sink: WritableStreamDefaultWriter<Uint8Array>;
  private readonly now = new Date();

  constructor(stream: WritableStream<Uint8Array>) {
    this.sink = stream.getWriter();
  }

  async add(path: string, data: Blob | Uint8Array | string): Promise<void> {
    const name = this.encoder.encode(path);
    if (name.length > UINT16_MAX) {
      throw new Error(`The path ${path} is too long for a zip.`);
    }
    const { dosDate, dosTime } = dosDateTime(this.now);
    const header = new DataView(new ArrayBuffer(LOCAL_HEADER_LENGTH));
    header.setUint32(0, LOCAL_SIGNATURE, true);
    header.setUint16(4, VERSION, true);
    header.setUint16(6, FLAG_DESCRIPTOR_UTF8, true);
    header.setUint16(8, METHOD_STORE, true);
    header.setUint16(10, dosTime, true);
    header.setUint16(12, dosDate, true);
    // CRC and sizes come after the data, in the descriptor.
    header.setUint16(26, name.length, true);
    header.setUint16(28, 0, true);
    const { offset } = this;
    await this.write(new Uint8Array(header.buffer));
    await this.write(name);

    let crc = 0;
    let size = 0;
    const bytes = typeof data === "string" ? this.encoder.encode(data) : data;
    if (bytes instanceof Uint8Array) {
      crc = crc32(bytes);
      size = bytes.length;
      await this.write(bytes);
    } else {
      const reader = bytes.stream().getReader();
      for (;;) {
        // biome-ignore lint/performance/noAwaitInLoops: the stream is read in order
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        crc = crc32(value, crc);
        size += value.length;
        await this.write(value);
      }
    }
    if (size > UINT32_MAX || this.offset > UINT32_MAX) {
      throw new Error(
        "The export is larger than 4 GB, which a plain zip cannot hold."
      );
    }
    const descriptor = new DataView(new ArrayBuffer(DESCRIPTOR_LENGTH));
    descriptor.setUint32(0, DESCRIPTOR_SIGNATURE, true);
    descriptor.setUint32(4, crc, true);
    descriptor.setUint32(8, size, true);
    descriptor.setUint32(12, size, true);
    await this.write(new Uint8Array(descriptor.buffer));
    this.records.push({ crc, dosDate, dosTime, name, offset, size });
  }

  async close(): Promise<void> {
    const directoryStart = this.offset;
    for (const record of this.records) {
      const header = new DataView(new ArrayBuffer(CENTRAL_HEADER_LENGTH));
      header.setUint32(0, CENTRAL_SIGNATURE, true);
      header.setUint16(4, VERSION, true);
      header.setUint16(6, VERSION, true);
      header.setUint16(8, FLAG_DESCRIPTOR_UTF8, true);
      header.setUint16(10, METHOD_STORE, true);
      header.setUint16(12, record.dosTime, true);
      header.setUint16(14, record.dosDate, true);
      header.setUint32(16, record.crc, true);
      header.setUint32(20, record.size, true);
      header.setUint32(24, record.size, true);
      header.setUint16(28, record.name.length, true);
      header.setUint32(42, record.offset, true);
      // biome-ignore lint/performance/noAwaitInLoops: the directory is written in order
      await this.write(new Uint8Array(header.buffer));
      await this.write(record.name);
    }
    const directorySize = this.offset - directoryStart;
    if (this.records.length > UINT16_MAX) {
      throw new Error("The export has too many files for a plain zip.");
    }
    const eocd = new DataView(new ArrayBuffer(EOCD_LENGTH));
    eocd.setUint32(0, EOCD_SIGNATURE, true);
    eocd.setUint16(8, this.records.length, true);
    eocd.setUint16(10, this.records.length, true);
    eocd.setUint32(12, directorySize, true);
    eocd.setUint32(16, directoryStart, true);
    await this.write(new Uint8Array(eocd.buffer));
    await this.sink.close();
  }

  private async write(bytes: Uint8Array): Promise<void> {
    await this.sink.write(bytes);
    this.offset += bytes.length;
  }
}

/** A sink that keeps the zip in memory, for when the browser cannot stream to disk. */
export function memorySink(): {
  blob: () => Blob;
  stream: WritableStream<Uint8Array>;
} {
  const parts: Uint8Array[] = [];
  return {
    blob: () => new Blob(parts as BlobPart[], { type: "application/zip" }),
    stream: new WritableStream<Uint8Array>({
      write(chunk) {
        parts.push(chunk);
      },
    }),
  };
}
