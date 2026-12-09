'use strict';

const fs = require('node:fs');
const path = require('node:path');

let cached = null;

/**
 * Loads spec/naps2-options.json — the single source of truth shared with the PHP SDK.
 * Search order: SCANBRIDGE_SPEC env, next to the executable (packaged builds),
 * agent/ (npm package), repository root (development).
 */
function loadSpec(file) {
  if (!file && cached) return cached;
  // Packaged single-executable builds embed the spec (see scripts/build-sea.js).
  if (!file && globalThis.__SCANBRIDGE_SPEC__) return (cached = compile(globalThis.__SCANBRIDGE_SPEC__));
  const candidates = file
    ? [file]
    : [
        process.env.SCANBRIDGE_SPEC,
        path.join(path.dirname(process.execPath), 'naps2-options.json'),
        path.join(__dirname, '..', 'naps2-options.json'),
        path.join(__dirname, '..', '..', 'spec', 'naps2-options.json'),
      ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      const spec = compile(JSON.parse(fs.readFileSync(candidate, 'utf8')));
      if (!file) cached = spec;
      return spec;
    }
  }
  throw new Error('naps2-options.json not found');
}

function compile(data) {
  const byKey = new Map(data.options.map((o) => [o.key, o]));
  return {
    data,
    options: data.options,
    option: (key) => byKey.get(key),
    has: (key) => byKey.has(key),
    pageSizes: data.pageSizes,
    drivers: (platform) => data.drivers[platform] || [],
    defaultDriver: (platform) => data.defaultDriver[platform] || null,
    outputFormat: (format) => data.outputFormats[String(format).toLowerCase()] || null,
    outputFormats: data.outputFormats,
    importExtensions: data.importExtensions,
    messages: data.messages.map((m) => ({ ...m, regex: new RegExp(m.pattern, 'i') })),
    progress: data.progress.map((p) => ({ ...p, regex: new RegExp(p.pattern) })),
    placeholders: data.placeholders,
    naps2Version: data.naps2Version,
  };
}

function currentPlatform() {
  if (process.platform === 'win32') return 'windows';
  if (process.platform === 'darwin') return 'macos';
  return 'linux';
}

module.exports = { loadSpec, compile, currentPlatform };
