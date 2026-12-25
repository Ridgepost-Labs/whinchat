'use strict';

const zlib = require('zlib');

// Inspect a .docx ZIP container before handing it to a parser.
// Rejects oversized entries, too many entries, high compression ratios and ZIP64.
// Declared sizes are only a first check: every entry is actually inflated with a
// hard output ceiling so a file that lies about its size cannot allocate gigabytes.
const LIMITS = Object.freeze({
  maxEntries: 2000,
  maxTotalUncompressed: 100 * 1024 * 1024,
  maxEntryUncompressed: 25 * 1024 * 1024,
  maxRatio: 120
});

function findEndOfCentralDirectory(buffer) {
  const min = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= min; i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) return i;
  }
  return -1;
}

function isTooLargeError(err) {
  return Boolean(err && (err.code === 'ERR_BUFFER_TOO_LARGE' || /maxOutputLength|output length|larger than/i.test(String(err.message || ''))));
}

function inspectZip(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) return { ok: false, reason: 'damaged' };
  const eocd = findEndOfCentralDirectory(buffer);
  if (eocd < 0) return { ok: false, reason: 'damaged' };
  const disk = buffer.readUInt16LE(eocd + 4);
  const cdDisk = buffer.readUInt16LE(eocd + 6);
  const entries = buffer.readUInt16LE(eocd + 10);
  const cdSize = buffer.readUInt32LE(eocd + 12);
  const cdOffset = buffer.readUInt32LE(eocd + 16);
  if (disk !== 0 || cdDisk !== 0 || entries === 0) return { ok: false, reason: 'damaged' };
  if (entries > LIMITS.maxEntries) return { ok: false, reason: 'zip_bomb' };
  if (cdOffset + cdSize > buffer.length) return { ok: false, reason: 'damaged' };

  const list = [];
  let declaredTotal = 0;
  let pos = cdOffset;
  for (let i = 0; i < entries; i++) {
    if (pos + 46 > buffer.length || buffer.readUInt32LE(pos) !== 0x02014b50) {
      return { ok: false, reason: 'damaged' };
    }
    const method = buffer.readUInt16LE(pos + 10);
    const compSize = buffer.readUInt32LE(pos + 20);
    const uncompSize = buffer.readUInt32LE(pos + 24);
    const nameLen = buffer.readUInt16LE(pos + 28);
    const extraLen = buffer.readUInt16LE(pos + 30);
    const commentLen = buffer.readUInt16LE(pos + 32);
    const localOffset = buffer.readUInt32LE(pos + 42);
    if (compSize === 0xffffffff || uncompSize === 0xffffffff || localOffset === 0xffffffff) {
      return { ok: false, reason: 'zip_bomb' };
    }
    if (uncompSize > LIMITS.maxEntryUncompressed) return { ok: false, reason: 'zip_bomb' };
    declaredTotal += uncompSize;
    if (declaredTotal > LIMITS.maxTotalUncompressed) return { ok: false, reason: 'zip_bomb' };
    if (compSize === 0) {
      if (uncompSize > 1024) return { ok: false, reason: 'zip_bomb' };
    } else if (uncompSize / compSize > LIMITS.maxRatio) {
      return { ok: false, reason: 'zip_bomb' };
    }
    list.push({ method, compSize, uncompSize, localOffset });
    pos += 46 + nameLen + extraLen + commentLen;
  }

  let actualTotal = 0;
  for (const entry of list) {
    if (entry.method !== 0 && entry.method !== 8) return { ok: false, reason: 'damaged' };
    const off = entry.localOffset;
    if (off + 30 > buffer.length || buffer.readUInt32LE(off) !== 0x04034b50) {
      return { ok: false, reason: 'damaged' };
    }
    const localNameLen = buffer.readUInt16LE(off + 26);
    const localExtraLen = buffer.readUInt16LE(off + 28);
    const start = off + 30 + localNameLen + localExtraLen;
    const end = start + entry.compSize;
    if (start > buffer.length || end > buffer.length) return { ok: false, reason: 'damaged' };

    const remaining = LIMITS.maxTotalUncompressed - actualTotal;
    const allowance = Math.min(LIMITS.maxEntryUncompressed, remaining);
    if (allowance < 0) return { ok: false, reason: 'zip_bomb' };
    let actual = 0;
    if (entry.compSize === 0) {
      actual = 0;
    } else if (entry.method === 0) {
      actual = entry.compSize;
      if (actual > allowance) return { ok: false, reason: 'zip_bomb' };
    } else {
      try {
        const inflated = zlib.inflateRawSync(buffer.subarray(start, end), { maxOutputLength: allowance + 1 });
        actual = inflated.length;
      } catch (err) {
        if (isTooLargeError(err)) return { ok: false, reason: 'zip_bomb' };
        return { ok: false, reason: 'damaged' };
      }
    }
    if (actual > allowance) return { ok: false, reason: 'zip_bomb' };
    if (actual > 0 && entry.compSize > 0 && actual / entry.compSize > LIMITS.maxRatio) {
      return { ok: false, reason: 'zip_bomb' };
    }
    actualTotal += actual;
  }
  return { ok: true, entries, totalUncompressed: actualTotal };
}

module.exports = { LIMITS, inspectZip };
