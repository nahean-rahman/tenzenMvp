// Streaming, deflated zip writer for exports that are generated row by row (M6 T6-22, performance review P1: the STL-10
// XLSX was built whole, ≈1.16 KB per row, over Vercel's 4.5 MB response limit at ≈3,900 rows). Each entry is written
// as a local header with general-purpose bit 3 set (CRC and sizes are not known up front), its deflated data as it is
// produced, then a data descriptor; the central directory follows the last entry (APPNOTE 6.3.10 §4.3.9, §4.4.4).
//
// Deflate: every piece of an entry is compressed on the libuv thread pool (`zlib.deflateRaw`, never a synchronous
// deflate on the event loop) as an independent raw-deflate segment ending in a sync flush (non-final blocks, byte
// aligned); the entry ends with an empty final block. Concatenated, the segments are one valid deflate stream (a
// segment's back-references never reach before its own start), so only one piece is held in memory at a time.
// UTF-8 names, no zip64: callers stay far below 4 GiB per entry and 65,535 entries (checked, never silently wrapped).
import { constants, crc32, deflateRaw } from "node:zlib";

export interface StreamedZipEntry {
  name: string;
  at: Date;
  /** The entry's bytes, piece by piece (each piece is deflated as it arrives). */
  data: AsyncIterable<Uint8Array> | Iterable<Uint8Array>;
}

const FLAGS = 0x0808; // bit 3: data descriptor follows; bit 11: UTF-8 name
const DEFLATE = 8;
const VERSION = 20;
const MAX_U32 = 0xffffffff;

function deflatePiece(data: Uint8Array, final: boolean): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    deflateRaw(data, { finishFlush: final ? constants.Z_FINISH : constants.Z_SYNC_FLUSH }, (err, out) => (err ? reject(err) : resolve(out))),
  );
}

function dosStamp(d: Date): { time: number; date: number } {
  return {
    time: ((d.getUTCHours() & 31) << 11) | ((d.getUTCMinutes() & 63) << 5) | (Math.floor(d.getUTCSeconds() / 2) & 31),
    date: (((d.getUTCFullYear() - 1980) & 127) << 9) | (((d.getUTCMonth() + 1) & 15) << 5) | (d.getUTCDate() & 31),
  };
}

function tooLarge(): Error {
  return new Error("zip-stream: entry or archive exceeds 4 GiB (zip64 is not supported)");
}

/** Yields the archive piece by piece: per entry the local header, the deflated data and the data descriptor, then the central directory. */
export async function* deflatedZipChunks(entries: AsyncIterable<StreamedZipEntry> | Iterable<StreamedZipEntry>): AsyncGenerator<Buffer> {
  const centrals: Buffer[] = [];
  let offset = 0;
  let count = 0;
  for await (const e of entries) {
    const name = Buffer.from(e.name, "utf8");
    const { time, date } = dosStamp(e.at);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(VERSION, 4);
    local.writeUInt16LE(FLAGS, 6);
    local.writeUInt16LE(DEFLATE, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    // CRC-32 and sizes (14..25) stay 0: they follow in the data descriptor (bit 3).
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const entryOffset = offset;
    yield Buffer.concat([local, name]);
    offset += local.length + name.length;

    let crc = 0;
    let size = 0;
    let compressed = 0;
    for await (const piece of e.data) {
      if (!piece.length) continue;
      crc = crc32(piece, crc);
      size += piece.length;
      const out = await deflatePiece(piece, false);
      compressed += out.length;
      if (size > MAX_U32 || compressed > MAX_U32) throw tooLarge();
      yield out;
    }
    const end = await deflatePiece(new Uint8Array(0), true);
    compressed += end.length;
    if (compressed > MAX_U32) throw tooLarge();
    yield end;

    const descriptor = Buffer.alloc(16);
    descriptor.writeUInt32LE(0x08074b50, 0);
    descriptor.writeUInt32LE(crc >>> 0, 4);
    descriptor.writeUInt32LE(compressed, 8);
    descriptor.writeUInt32LE(size, 12);
    yield descriptor;
    offset += compressed + descriptor.length;
    if (offset > MAX_U32) throw tooLarge();

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(VERSION, 4);
    central.writeUInt16LE(VERSION, 6);
    central.writeUInt16LE(FLAGS, 8);
    central.writeUInt16LE(DEFLATE, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc >>> 0, 16);
    central.writeUInt32LE(compressed, 20);
    central.writeUInt32LE(size, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(entryOffset, 42);
    centrals.push(central, name);
    count += 1;
    if (count > 0xffff) throw tooLarge();
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  yield Buffer.concat([cd, end]);
}

/** A ReadableStream over an async chunk generator: a chunk is produced only when the consumer pulls. */
export function chunkStream(chunks: AsyncGenerator<Buffer>): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await chunks.next();
        if (done) controller.close();
        else controller.enqueue(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
      } catch (e) {
        controller.error(e);
      }
    },
    async cancel() {
      await chunks.return(undefined);
    },
  });
}
