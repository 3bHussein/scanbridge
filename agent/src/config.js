'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DEFAULTS = Object.freeze({
  host: '127.0.0.1',
  port: 17821,
  /** Origins allowed to request pairing. Empty = any origin may ask, but the user must type the code shown by the agent. */
  allowedOrigins: [],
  /** NAPS2 path or command array; null = auto-detect. */
  naps2: null,
  tempDir: null,
  logLevel: 'info',
  logFile: null,
  /** Show pairing codes as desktop notifications (needed when running in the background). */
  notifications: true,
  features: { email: false, install: false, profiles: false },
  limits: {
    maxUploadBytes: 100 * 1024 * 1024,
    maxJsonBytes: 1024 * 1024,
    maxPagesPerSession: 500,
    maxSessionsPerClient: 10,
    maxJobsPerClient: 20,
    scanTimeoutSeconds: 900,
    convertTimeoutSeconds: 600,
    convertConcurrency: 2,
    jobTtlSeconds: 3600,
    sessionTtlSeconds: 7200,
    pairingCodeTtlSeconds: 120,
    pairingMaxAttempts: 5,
  },
  tokens: [],
});

function defaultConfigPath(env = process.env, platform = process.platform) {
  if (env.SCANBRIDGE_AGENT_CONFIG) return env.SCANBRIDGE_AGENT_CONFIG;
  if (platform === 'win32') {
    return path.join(env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'ScanBridge', 'agent.json');
  }
  if (platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'ScanBridge', 'agent.json');
  return path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'scanbridge', 'agent.json');
}

function merge(base, override) {
  const out = { ...base };
  for (const [k, v] of Object.entries(override || {})) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' ? merge(base[k], v) : v;
  }
  return out;
}

function validateOrigin(origin) {
  if (typeof origin !== 'string') return false;
  return /^https?:\/\/(\*\.)?[a-z0-9.-]+(:\d{1,5})?$/i.test(origin) || /^https?:\/\/\[[0-9a-f:]+\](:\d{1,5})?$/i.test(origin);
}

class Config {
  constructor(file, data) {
    this.file = file;
    this.data = data;
  }

  static load(file = defaultConfigPath(), overrides = {}) {
    let stored = {};
    if (file && fs.existsSync(file)) {
      stored = JSON.parse(fs.readFileSync(file, 'utf8'));
    }
    const data = merge(merge(DEFAULTS, stored), overrides);
    const env = process.env;
    if (env.SCANBRIDGE_AGENT_PORT) data.port = Number(env.SCANBRIDGE_AGENT_PORT);
    if (env.SCANBRIDGE_AGENT_ORIGINS) data.allowedOrigins = env.SCANBRIDGE_AGENT_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
    if (env.SCANBRIDGE_LOG_LEVEL) data.logLevel = env.SCANBRIDGE_LOG_LEVEL;

    if (!['127.0.0.1', 'localhost', '::1'].includes(data.host) && !data.allowRemote) {
      throw new Error('Refusing to listen on a non-loopback address. Set "allowRemote": true to override (not recommended).');
    }
    if (!Number.isInteger(data.port) || data.port < 1 || data.port > 65535) throw new Error('Invalid port.');
    for (const o of data.allowedOrigins) if (!validateOrigin(o)) throw new Error(`Invalid origin in allowedOrigins: ${o}`);
    return new Config(file, data);
  }

  get(key) {
    return this.data[key];
  }

  /** Persists tokens and settings (owner read/write only). */
  save() {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
}

module.exports = { Config, DEFAULTS, defaultConfigPath, validateOrigin, merge };
