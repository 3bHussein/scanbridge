'use strict';

const fs = require('node:fs');

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };
const SECRET_KEYS = /token|password|secret|authorization|pairingcode/i;

function redact(value, depth = 0) {
  if (depth > 5 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = SECRET_KEYS.test(k) ? '[redacted]' : redact(v, depth + 1);
  return out;
}

/** Structured JSON-lines logger. Secrets are redacted by key name. */
function createLogger({ level = 'info', file = null, stream = process.stderr } = {}) {
  const min = LEVELS[level] ?? LEVELS.info;
  const fileStream = file ? fs.createWriteStream(file, { flags: 'a', mode: 0o600 }) : null;
  const write = (lvl, msg, fields = {}) => {
    if (LEVELS[lvl] < min) return;
    const line = JSON.stringify({ ts: new Date().toISOString(), level: lvl, msg, ...redact(fields) }) + '\n';
    stream.write(line);
    fileStream?.write(line);
  };
  return {
    debug: (m, f) => write('debug', m, f),
    info: (m, f) => write('info', m, f),
    warn: (m, f) => write('warn', m, f),
    error: (m, f) => write('error', m, f),
    /** Human-facing notice (pairing codes) printed regardless of log level. */
    notice: (text) => process.stdout.write(text + '\n'),
  };
}

module.exports = { createLogger, redact };
