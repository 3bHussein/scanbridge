'use strict';

/**
 * Reads and writes the resolution (DPI) stored in JPEG (JFIF APP0) and PNG (pHYs) files.
 *
 * Pages edited in the browser are re-encoded by a <canvas>, which drops the DPI.
 * NAPS2 sizes PDF pages from it, so the agent copies the original page's DPI onto
 * the edited image; otherwise a 300 DPI A4 scan would become a 35-inch page.
 */

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const isJpeg = (b) => b.length > 4 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const isPng = (b) => b.length > 33 && b.subarray(0, 8).equals(PNG_SIG);

/** Iterates JPEG marker segments before the image data: yields { marker, offset, length }. */
function* jpegSegments(b) {
  let i = 2;
  while (i + 4 <= b.length && b[i] === 0xff) {
    const marker = b[i + 1];
    if (marker === 0xda || marker === 0xd9) return; // start of scan / end of image
    const length = b.readUInt16BE(i + 2);
    if (length < 2 || i + 2 + length > b.length) return;
    yield { marker, offset: i, length };
    i += 2 + length;
  }
}

/** Iterates PNG chunks: yields { type, offset, length } (offset of the length field). */
function* pngChunks(b) {
  let i = 8;
  while (i + 12 <= b.length) {
    const length = b.readUInt32BE(i);
    const type = b.toString('latin1', i + 4, i + 8);
    if (i + 12 + length > b.length) return;
    yield { type, offset: i, length };
    if (type === 'IEND') return;
    i += 12 + length;
  }
}

/** @returns {{x: number, y: number} | null} dots per inch, or null when unknown. */
function readDpi(b) {
  if (isJpeg(b)) {
    for (const s of jpegSegments(b)) {
      if (s.marker === 0xe0 && s.length >= 16 && b.toString('latin1', s.offset + 4, s.offset + 9) === 'JFIF\0') {
        const units = b[s.offset + 11];
        const x = b.readUInt16BE(s.offset + 12);
        const y = b.readUInt16BE(s.offset + 14);
        if (units === 1 && x && y) return { x, y };
        if (units === 2 && x && y) return { x: Math.round(x * 2.54), y: Math.round(y * 2.54) };
        return null;
      }
    }
    return null;
  }
  if (isPng(b)) {
    for (const c of pngChunks(b)) {
      if (c.type === 'pHYs' && c.length === 9) {
        const d = c.offset + 8;
        if (b[d + 8] !== 1) return null; // unit 1 = metre
        return { x: Math.round(b.readUInt32BE(d) * 0.0254), y: Math.round(b.readUInt32BE(d + 4) * 0.0254) };
      }
    }
  }
  return null;
}

/** Returns a copy of the image with its resolution set to dpi (JPEG and PNG; other data unchanged). */
function setDpi(b, dpi) {
  const x = Math.max(1, Math.min(65535, Math.round(dpi.x)));
  const y = Math.max(1, Math.min(65535, Math.round(dpi.y)));
  if (isJpeg(b)) {
    for (const s of jpegSegments(b)) {
      if (s.marker === 0xe0 && s.length >= 16 && b.toString('latin1', s.offset + 4, s.offset + 9) === 'JFIF\0') {
        const out = Buffer.from(b);
        out[s.offset + 11] = 1;
        out.writeUInt16BE(x, s.offset + 12);
        out.writeUInt16BE(y, s.offset + 14);
        return out;
      }
    }
    // No JFIF header: insert one right after SOI.
    const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01, 0, 0, 0, 0, 0x00, 0x00]);
    app0.writeUInt16BE(x, 12);
    app0.writeUInt16BE(y, 14);
    return Buffer.concat([b.subarray(0, 2), app0, b.subarray(2)]);
  }
  if (isPng(b)) {
    const data = Buffer.alloc(9);
    data.writeUInt32BE(Math.round(x / 0.0254), 0);
    data.writeUInt32BE(Math.round(y / 0.0254), 4);
    data[8] = 1;
    const typeAndData = Buffer.concat([Buffer.from('pHYs', 'latin1'), data]);
    const chunk = Buffer.alloc(12 + 9);
    chunk.writeUInt32BE(9, 0);
    typeAndData.copy(chunk, 4);
    chunk.writeUInt32BE(crc32(typeAndData), 17);
    const parts = [];
    let last = 8;
    let inserted = false;
    for (const c of pngChunks(b)) {
      const end = c.offset + 12 + c.length;
      if (c.type === 'pHYs') {
        // Already inserted after IHDR: drop the old chunk.
        parts.push(b.subarray(last, c.offset));
        last = end;
      } else if (c.type === 'IHDR' && !inserted) {
        parts.push(b.subarray(last, end), chunk);
        inserted = true;
        last = end;
      }
    }
    parts.push(b.subarray(last));
    return Buffer.concat([b.subarray(0, 8), ...parts]);
  }
  return b;
}

module.exports = { readDpi, setDpi, crc32 };
