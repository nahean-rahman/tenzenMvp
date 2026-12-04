// A strict zip reader for tests (T6-22): walks the central directory, checks each local header against it, inflates
// the entry (stored or deflated), verifies CRC-32 and size, and for bit-3 entries the data descriptor that follows.
import { crc32, inflateRawSync } from "node:zlib";

export interface ZipFile {
  name: string;
  flags: number;
  method: number;
  data: Buffer;
}

export function readZip(buf: Buffer): ZipFile[] {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error("no end of central directory");
  const count = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  let p = buf.readUInt32LE(eocd + 16);
  if (p + cdSize !== eocd) throw new Error("central directory does not end at the EOCD record");
  const out: ZipFile[] = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error(`bad central header ${i}`);
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    p += 46 + nameLen + extraLen + commentLen;

    if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error(`bad local header ${name}`);
    if (buf.readUInt16LE(local + 6) !== flags || buf.readUInt16LE(local + 8) !== method) throw new Error(`local/central mismatch ${name}`);
    const lNameLen = buf.readUInt16LE(local + 26);
    if (buf.subarray(local + 30, local + 30 + lNameLen).toString("utf8") !== name) throw new Error(`local name mismatch ${name}`);
    const start = local + 30 + lNameLen + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + csize);
    const data = method === 0 ? Buffer.from(raw) : method === 8 ? inflateRawSync(raw) : null;
    if (!data) throw new Error(`unsupported method ${method}`);
    if (data.length !== size) throw new Error(`size mismatch ${name}`);
    if ((crc32(data) >>> 0) !== crc) throw new Error(`crc mismatch ${name}`);
    if (flags & 0x8) {
      const d = start + csize;
      if (buf.readUInt32LE(d) !== 0x08074b50) throw new Error(`no data descriptor ${name}`);
      if (buf.readUInt32LE(d + 4) !== crc || buf.readUInt32LE(d + 8) !== csize || buf.readUInt32LE(d + 12) !== size) {
        throw new Error(`data descriptor mismatch ${name}`);
      }
    } else if (buf.readUInt32LE(local + 14) !== crc || buf.readUInt32LE(local + 18) !== csize) {
      throw new Error(`local sizes mismatch ${name}`);
    }
    out.push({ name, flags, method, data });
  }
  return out;
}
