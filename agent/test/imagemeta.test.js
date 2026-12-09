'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { readDpi, setDpi, crc32 } = require('../src/imagemeta');

const JFIF_300 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, 0x01, 0x2c, 0x01, 0x2c, 0, 0, 0xff, 0xd9]);
// What a browser <canvas> typically writes: JFIF with "no units", aspect 1:1.
const JFIF_NOUNITS = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);
const NO_APP0 = Buffer.from([0xff, 0xd8, 0xff, 0xdb, 0, 3, 0, 0xff, 0xd9]);

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function png({ phys } = {}) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // grayscale
  const parts = [Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', ihdr)];
  if (phys) {
    const d = Buffer.alloc(9);
    d.writeUInt32BE(Math.round(phys / 0.0254), 0);
    d.writeUInt32BE(Math.round(phys / 0.0254), 4);
    d[8] = 1;
    parts.push(chunk('pHYs', d));
  }
  parts.push(chunk('IDAT', zlib.deflateSync(Buffer.from([0, 128]))), chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

/** Checks every chunk CRC so a corrupted PNG fails the test. */
function assertValidPng(b) {
  let i = 8;
  const types = [];
  while (i < b.length) {
    const len = b.readUInt32BE(i);
    const td = b.subarray(i + 4, i + 8 + len);
    assert.equal(b.readUInt32BE(i + 8 + len), crc32(td), `CRC of ${td.toString('latin1', 0, 4)}`);
    types.push(td.toString('latin1', 0, 4));
    i += 12 + len;
  }
  assert.equal(i, b.length);
  return types;
}

test('crc32 matches the PNG reference value', () => {
  assert.equal(crc32(Buffer.from('IEND', 'latin1')), 0xae426082);
});

test('reads JPEG resolution from the JFIF header', () => {
  assert.deepEqual(readDpi(JFIF_300), { x: 300, y: 300 });
  assert.equal(readDpi(JFIF_NOUNITS), null);
  assert.equal(readDpi(NO_APP0), null);
  assert.equal(readDpi(Buffer.from('%PDF-1.4')), null);
});

test('writes JPEG resolution, patching or inserting JFIF', () => {
  const patched = setDpi(JFIF_NOUNITS, { x: 200, y: 150 });
  assert.equal(patched.length, JFIF_NOUNITS.length);
  assert.deepEqual(readDpi(patched), { x: 200, y: 150 });
  const inserted = setDpi(NO_APP0, { x: 300, y: 300 });
  assert.deepEqual(readDpi(inserted), { x: 300, y: 300 });
  assert.deepEqual(inserted.subarray(inserted.length - NO_APP0.length + 2), NO_APP0.subarray(2));
});

test('reads and writes PNG pHYs without corrupting the file', () => {
  const plain = png();
  assert.equal(readDpi(plain), null);
  const withDpi = setDpi(plain, { x: 300, y: 300 });
  assert.deepEqual(readDpi(withDpi), { x: 300, y: 300 });
  assert.deepEqual(assertValidPng(withDpi), ['IHDR', 'pHYs', 'IDAT', 'IEND']);

  const replaced = setDpi(png({ phys: 72 }), { x: 600, y: 600 });
  assert.deepEqual(readDpi(replaced), { x: 600, y: 600 });
  assert.deepEqual(assertValidPng(replaced), ['IHDR', 'pHYs', 'IDAT', 'IEND']);
});

test('leaves other data untouched', () => {
  const pdf = Buffer.from('%PDF-1.4');
  assert.equal(setDpi(pdf, { x: 300, y: 300 }), pdf);
});
