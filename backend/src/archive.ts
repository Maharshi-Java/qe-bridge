import { crc32, inflateRawSync } from 'node:zlib';
import { RequestError } from './contracts.js';
import { projectLimits as cap } from './project-policy.js';

export interface Entry { path: string; bytes?: Buffer; size: number; directory?: boolean }
export function bound(value: number, max: number) {
  if (value > max) throw new RequestError('TOO_LARGE');
}

function check(condition: boolean) {
  if (!condition) throw new RequestError('INVALID_ARCHIVE');
}

// Strict single-disk ZIP32. Walk the directory and require contiguous, matching
// local records. Ignore no trailing payloads or ambiguous alternate names.
export function unzip(zip: Buffer): Entry[] {
  bound(zip.length, cap.archive);
  try {
    const u16 = (i: number) => zip.readUInt16LE(i);
    const u32 = (i: number) => zip.readUInt32LE(i);
    let end = zip.length - 22;
    while (end >= Math.max(0, zip.length - 65557) && u32(end) !== 0x06054b50) end--;
    check(end >= 0 && u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === zip.length);
    const count = u16(end + 10);
    check(count > 0 && u32(end + 4) === 0 && count === u16(end + 8));
    bound(count, cap.entries);
    const central = u32(end + 16);
    check(central + u32(end + 12) === end);
    const entries: Entry[] = [];
    const spans: [number, number][] = [];
    let pos = central, total = 0;
    function extras(start: number, length: number) {
      const stop = start + length;
      while (start < stop) {
        // Time and UID/GID metadata only. Reject link and ZIP64 extensions.
        check([0x5455, 0x7875, 0x000a, 0x5855, 0x7855].includes(u16(start)));
        start += 4 + u16(start + 2);
      }
      check(start === stop);
    }
    for (let index = 0; index < count; index++) {
      check(u32(pos) === 0x02014b50 && u16(pos + 34) === 0);
      const flags = u16(pos + 8), method = u16(pos + 10);
      const crc = u32(pos + 16), packed = u32(pos + 20), size = u32(pos + 24);
      const len = u16(pos + 28), extra = u16(pos + 30), attrs = u32(pos + 38);
      const local = u32(pos + 42);
      check((flags & ~0x80e) === 0 && (method === 0 || method === 8) && len > 0 && len <= 1024);
      const name = zip.subarray(pos + 46, pos + 46 + len);
      const path = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(name);
      const directory = path.endsWith('/');
      const kind = attrs >>> 28;
      check((!kind || kind === (directory ? 4 : 8)) && !(attrs & 0x408)
        && (!(attrs & 16) || directory) && (!directory || !size));
      bound(size, cap.file);
      bound(total += size, cap.total);
      bound(size, Math.max(1, packed) * 150);
      extras(pos + 46 + len, extra);
      pos += 46 + len + extra + u16(pos + 32);
      check(pos <= end && u32(local) === 0x04034b50 && u16(local + 6) === flags
        && u16(local + 8) === method && u16(local + 26) === len
        && name.equals(zip.subarray(local + 30, local + 30 + len)));
      const localExtra = u16(local + 28);
      extras(local + 30 + len, localExtra);
      const start = local + 30 + len + localExtra;
      let stop = start + packed;
      check(stop <= central);
      const matches = (at: number) => u32(at) === crc && u32(at + 4) === packed && u32(at + 8) === size;
      if (flags & 8) {
        if (u32(stop) === 0x08074b50) stop += 4;
        check(matches(stop));
        stop += 12;
      } else check(matches(local + 14));
      check(stop <= central && !spans.some(([a, b]) => a < stop && local < b));
      spans.push([local, stop]);
      const payload = zip.subarray(start, start + packed);
      const bytes = method === 0 ? payload : inflateRawSync(payload, { maxOutputLength: Math.max(1, size) });
      check(bytes.length === size && crc32(bytes) === crc);
      entries.push({ path: directory ? path.slice(0, -1) : path, bytes, size, directory });
    }
    check(pos === end && spans.reduce((n, [a, b]) => n + b - a, 0) === central);
    return entries;
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError('INVALID_ARCHIVE');
  }
}
