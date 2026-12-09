// Pure image-edit maths (the canvas part runs only in browsers).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultEdits, normalizeEdits, normalizeCrop, isIdentity, rotatedSize, cropRect, outputSize, toneTable, adjustPixels,
} from '../src/scanbridge-edit.js';

test('normalizeEdits clamps, snaps and drops unknown keys', () => {
  const e = normalizeEdits({ rotate: -90, angle: 99, brightness: -500, contrast: '20', gamma: 0, threshold: 999, grayscale: 1, evil: 'x' });
  assert.equal(e.rotate, 270);
  assert.equal(e.angle, 45);
  assert.equal(e.brightness, -100);
  assert.equal(e.contrast, 20);
  assert.equal(e.gamma, 0.2);
  assert.equal(e.threshold, 254);
  assert.equal(e.grayscale, true);
  assert.ok(!('evil' in e));
  assert.equal(normalizeEdits({ rotate: 450 }).rotate, 90);
  assert.equal(normalizeEdits({ rotate: 'NaN' }).rotate, 0);
  assert.equal(normalizeEdits({ threshold: null }).threshold, null);
});

test('crop is clamped into the image and full crops become null', () => {
  assert.equal(normalizeCrop(null), null);
  assert.equal(normalizeCrop({ x: 0, y: 0, width: 1, height: 1 }), null);
  assert.deepEqual(normalizeCrop({ x: 0.5, y: -1, width: 2, height: 0.5 }), { x: 0.5, y: 0, width: 0.5, height: 0.5 });
  const tiny = normalizeCrop({ x: 1, y: 1, width: 0, height: 0 });
  assert.ok(tiny.width > 0 && tiny.height > 0 && tiny.x + tiny.width <= 1 && tiny.y + tiny.height <= 1);
});

test('identity detection', () => {
  assert.equal(isIdentity(defaultEdits()), true);
  assert.equal(isIdentity({ angle: 0.1 }), false);
  assert.equal(isIdentity({ crop: { x: 0.1, y: 0, width: 0.9, height: 1 } }), false);
  assert.equal(isIdentity({ gamma: 1.5 }), false);
});

test('geometry: rotation bounding boxes and crop rectangles', () => {
  assert.deepEqual(rotatedSize(2550, 3300, 90), { width: 3300, height: 2550 });
  assert.deepEqual(rotatedSize(2550, 3300, 180), { width: 2550, height: 3300 });
  const r = rotatedSize(1000, 1000, 45);
  assert.equal(r.width, 1414);
  assert.deepEqual(cropRect(1000, 800, { x: 0.1, y: 0.25, width: 0.5, height: 0.5 }), { x: 100, y: 200, width: 500, height: 400 });
  assert.deepEqual(outputSize(2550, 3300, { rotate: 90, crop: { x: 0, y: 0, width: 0.5, height: 1 } }), { width: 1650, height: 2550 });
  assert.deepEqual(outputSize(2550, 3300, {}), { width: 2550, height: 3300 });
});

test('tone table: neutral is identity, brightness and contrast move values', () => {
  const neutral = toneTable(defaultEdits());
  for (let i = 0; i < 256; i++) assert.equal(neutral[i], i);
  const bright = toneTable({ brightness: 20 });
  assert.equal(bright[100], 151);
  assert.equal(bright[255], 255);
  const contrast = toneTable({ contrast: 50 });
  assert.ok(contrast[64] < 64 && contrast[192] > 192);
  assert.equal(contrast[128], 128);
  const gamma = toneTable({ gamma: 2 });
  assert.ok(gamma[64] > 64 && gamma[0] === 0 && gamma[255] === 255);
});

test('pixels: grayscale and black & white keep alpha', () => {
  const px = () => new Uint8ClampedArray([255, 0, 0, 200, 10, 200, 30, 255]);
  const g = adjustPixels(px(), { grayscale: true });
  assert.deepEqual([...g], [76, 76, 76, 200, 124, 124, 124, 255]);
  const bw = adjustPixels(px(), { threshold: 100 });
  assert.deepEqual([...bw], [0, 0, 0, 200, 255, 255, 255, 255]);
  const same = px();
  assert.equal(adjustPixels(same, {}), same);
  assert.deepEqual([...same], [...px()]);
});
