'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');
const { inspectZip, LIMITS } = require('../src/zip-guard');
const { crc32 } = require('./support/docx-build');

function lyingZip(name, payload, declaredUncompressed) {
  const nameBuf = Buffer.from(name, 'utf8');
  const compressed = zlib.deflateRawSync(payload);
  const crc = crc32(payload);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(compressed.length, 18);
  local.writeUInt32LE(declaredUncompressed, 22);
  local.writeUInt16LE(nameBuf.length, 26);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(compressed.length, 20);
  central.writeUInt32LE(declaredUncompressed, 24);
  central.writeUInt16LE(nameBuf.length, 28);
  central.writeUInt32LE(0, 42);
  const cd = Buffer.concat([central, nameBuf]);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(local.length + nameBuf.length + compressed.length, 16);
  return Buffer.concat([local, nameBuf, compressed, cd, eocd]);
}

test('ZIP guard rejects a file whose declared size lies about real inflated bytes', () => {
  const payload = Buffer.alloc(LIMITS.maxEntryUncompressed + 1024 * 1024, 0x41);
  const archive = lyingZip('word/document.xml', payload, 100);
  const result = inspectZip(archive);
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'zip_bomb');
});
