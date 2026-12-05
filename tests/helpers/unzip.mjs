import assert from "node:assert/strict";
import { inflateRawSync, crc32 as zlibCrc } from "node:zlib";

/** Independent ZIP reader: central directory first, then every local header; checks sizes and CRC. */
export function unzip(u8) {
  const b = Buffer.from(u8), end = b.lastIndexOf(Buffer.from([0x50, 0x4B, 5, 6])); assert.ok(end >= 0, "end of the central directory"); assert.equal(end + 22, b.length);
  const count = b.readUInt16LE(end + 10), files = {}; let p = b.readUInt32LE(end + 16); assert.equal(p + b.readUInt32LE(end + 12), end);
  for (let i = 0; i < count; i++) {
    assert.equal(b.readUInt32LE(p), 0x02014B50); const method = b.readUInt16LE(p + 10), crc = b.readUInt32LE(p + 16), packed = b.readUInt32LE(p + 20), size = b.readUInt32LE(p + 24), nl = b.readUInt16LE(p + 28), at = b.readUInt32LE(p + 42), name = b.toString("utf8", p + 46, p + 46 + nl);
    assert.equal(b.readUInt32LE(at), 0x04034B50); assert.equal(b.readUInt32LE(at + 14), crc); assert.equal(b.toString("utf8", at + 30, at + 30 + b.readUInt16LE(at + 26)), name);
    const from = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28), raw = b.subarray(from, from + packed), data = method === 8 ? inflateRawSync(raw) : raw;
    assert.equal(data.length, size, name); assert.equal(zlibCrc(data) >>> 0, crc, name + ": CRC"); assert.ok(!(name in files), "each name once"); files[name] = data; p += 46 + nl + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return files;
}
