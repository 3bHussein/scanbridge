/**
 * ScanBridge page editing: crop, straighten (manual deskew), rotate, flip, brightness,
 * contrast, gamma, grayscale and black & white. Runs in the browser with <canvas>;
 * no dependencies. NAPS2.Console has no flags for these, so edits are applied here
 * and the result replaces the page on the agent (ScanSession.editPage()).
 *
 *   import { editImage, defaultEdits } from './scanbridge-edit.js';
 *   const blob = await editImage(pageBlob, { ...defaultEdits(), angle: -1.5, brightness: 10,
 *     crop: { x: 0.05, y: 0.05, width: 0.9, height: 0.9 } });
 *
 * Edits are applied in this order: rotate + straighten → flip → crop → tone.
 * Crop is relative (0..1) to the rotated and flipped image (what the user sees),
 * so it does not depend on resolution.
 */

export const EDIT_LIMITS = Object.freeze({
  angle: [-45, 45],
  brightness: [-100, 100],
  contrast: [-100, 100],
  gamma: [0.2, 5],
  threshold: [1, 254],
});

export function defaultEdits() {
  return {
    rotate: 0, // 0, 90, 180, 270 (clockwise)
    angle: 0, // straighten, degrees clockwise, -45..45
    crop: null, // { x, y, width, height } relative to the rotated image, or null
    flipH: false,
    flipV: false,
    brightness: 0, // -100..100
    contrast: 0, // -100..100
    gamma: 1, // 0.2..5 (>1 brightens mid-tones)
    grayscale: false,
    threshold: null, // 1..254: black & white at this level, or null
  };
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

/** Validates and clamps edits; unknown keys are dropped. */
export function normalizeEdits(edits = {}) {
  const d = defaultEdits();
  const e = { ...d };
  e.rotate = ((Math.round(num(edits.rotate, 0) / 90) * 90) % 360 + 360) % 360;
  e.angle = clamp(num(edits.angle, 0), ...EDIT_LIMITS.angle);
  e.brightness = clamp(num(edits.brightness, 0), ...EDIT_LIMITS.brightness);
  e.contrast = clamp(num(edits.contrast, 0), ...EDIT_LIMITS.contrast);
  e.gamma = clamp(num(edits.gamma, 1), ...EDIT_LIMITS.gamma);
  e.flipH = Boolean(edits.flipH);
  e.flipV = Boolean(edits.flipV);
  e.grayscale = Boolean(edits.grayscale);
  e.threshold = edits.threshold === null || edits.threshold === undefined || edits.threshold === false
    ? null
    : clamp(Math.round(num(edits.threshold, 128)), ...EDIT_LIMITS.threshold);
  e.crop = normalizeCrop(edits.crop);
  return e;
}

/** Clamps a relative crop rectangle into the image; null when it covers (almost) everything. */
export function normalizeCrop(crop) {
  if (!crop) return null;
  let x = clamp(num(crop.x, 0), 0, 1);
  let y = clamp(num(crop.y, 0), 0, 1);
  let width = clamp(num(crop.width, 1), 0, 1 - x);
  let height = clamp(num(crop.height, 1), 0, 1 - y);
  const MIN = 0.01;
  if (width < MIN) width = Math.min(MIN, 1 - (x = Math.min(x, 1 - MIN)));
  if (height < MIN) height = Math.min(MIN, 1 - (y = Math.min(y, 1 - MIN)));
  if (x < 0.0005 && y < 0.0005 && width > 0.999 && height > 0.999) return null;
  return { x, y, width, height };
}

/** True when the edits change nothing. */
export function isIdentity(edits) {
  const e = normalizeEdits(edits);
  return !e.rotate && !e.angle && !e.crop && !e.flipH && !e.flipV && !e.brightness && !e.contrast && e.gamma === 1 && !e.grayscale && e.threshold === null;
}

/** Size of a w×h image rotated by `degrees` (bounding box). */
export function rotatedSize(width, height, degrees) {
  const r = (degrees * Math.PI) / 180;
  const c = Math.abs(Math.cos(r));
  const s = Math.abs(Math.sin(r));
  // Round away float noise so 90° rotations give exact sizes.
  const round = (v) => Math.max(1, Math.round(v - 1e-6));
  return { width: round(width * c + height * s), height: round(width * s + height * c) };
}

/** Pixel rectangle of the crop inside an image of the given size. */
export function cropRect(width, height, crop) {
  const c = normalizeCrop(crop);
  if (!c) return { x: 0, y: 0, width, height };
  const x = Math.round(c.x * width);
  const y = Math.round(c.y * height);
  return {
    x,
    y,
    width: Math.max(1, Math.min(width - x, Math.round(c.width * width))),
    height: Math.max(1, Math.min(height - y, Math.round(c.height * height))),
  };
}

/** Output size of an image of width×height after the geometric edits. */
export function outputSize(width, height, edits) {
  const e = normalizeEdits(edits);
  const r = rotatedSize(width, height, e.rotate + e.angle);
  const c = cropRect(r.width, r.height, e.crop);
  return { width: c.width, height: c.height };
}

/** 256-entry lookup table for brightness, contrast and gamma. */
export function toneTable(edits) {
  const e = normalizeEdits(edits);
  const lut = new Uint8ClampedArray(256);
  const c = e.contrast * 2.55;
  const factor = (259 * (c + 255)) / (255 * (259 - c));
  const b = e.brightness * 2.55;
  for (let i = 0; i < 256; i++) {
    let v = factor * (i - 128) + 128 + b;
    v = clamp(v, 0, 255);
    if (e.gamma !== 1) v = 255 * Math.pow(v / 255, 1 / e.gamma);
    lut[i] = Math.round(v);
  }
  return lut;
}

/** Applies tone edits in place to RGBA pixel data (ImageData.data). */
export function adjustPixels(data, edits) {
  const e = normalizeEdits(edits);
  const toneless = !e.brightness && !e.contrast && e.gamma === 1;
  if (toneless && !e.grayscale && e.threshold === null) return data;
  const lut = toneTable(e);
  const gray = e.grayscale || e.threshold !== null;
  for (let i = 0; i < data.length; i += 4) {
    let r = lut[data[i]];
    let g = lut[data[i + 1]];
    let b = lut[data[i + 2]];
    if (gray) {
      let y = 0.299 * r + 0.587 * g + 0.114 * b;
      if (e.threshold !== null) y = y >= e.threshold ? 255 : 0;
      r = g = b = y;
    }
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
  }
  return data;
}

// ------------------------------------------------------------------ browser

function makeCanvas(width, height) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return c;
}

/** Decodes a Blob/File into an ImageBitmap (or an <img> where createImageBitmap is missing). */
export async function loadImage(blob) {
  if (typeof createImageBitmap === 'function') return createImageBitmap(blob);
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Draws `source` with the edits applied and returns the canvas.
 * `scale` (≤ 1) renders a smaller preview.
 */
export function renderEdits(source, edits, { scale = 1, background = '#ffffff' } = {}) {
  const e = normalizeEdits(edits);
  const sw = (source.naturalWidth || source.width) * scale;
  const sh = (source.naturalHeight || source.height) * scale;
  const deg = e.rotate + e.angle;
  const rot = rotatedSize(sw, sh, deg);
  const crop = cropRect(rot.width, rot.height, e.crop);
  const canvas = makeCanvas(crop.width, crop.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = background; // corners uncovered by straightening become white paper
  ctx.fillRect(0, 0, crop.width, crop.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.save();
  ctx.translate(-crop.x, -crop.y);
  ctx.translate(rot.width / 2, rot.height / 2);
  ctx.scale(e.flipH ? -1 : 1, e.flipV ? -1 : 1);
  ctx.rotate((deg * Math.PI) / 180);
  ctx.drawImage(source, -sw / 2, -sh / 2, sw, sh);
  ctx.restore();
  const tone = e.brightness || e.contrast || e.gamma !== 1 || e.grayscale || e.threshold !== null;
  if (tone) {
    const img = ctx.getImageData(0, 0, crop.width, crop.height);
    adjustPixels(img.data, e);
    ctx.putImageData(img, 0, 0);
  }
  return canvas;
}

async function canvasToBlob(canvas, type, quality) {
  if (canvas.convertToBlob) return canvas.convertToBlob({ type, quality });
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Encoding failed.'))), type, quality));
}

/**
 * Applies edits to an image Blob and returns a new Blob.
 * Black & white output is PNG (sharp, small); otherwise the input type (JPEG or PNG) is kept.
 */
export async function editImage(blob, edits, { type, quality = 0.92 } = {}) {
  const e = normalizeEdits(edits);
  const image = await loadImage(blob);
  try {
    const canvas = renderEdits(image, e);
    const outType = type || (e.threshold !== null || blob.type === 'image/png' ? 'image/png' : 'image/jpeg');
    return await canvasToBlob(canvas, outType, quality);
  } finally {
    image.close?.();
  }
}
