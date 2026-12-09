'use strict';

const crypto = require('node:crypto');

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const randomId = (bytes = 12) => crypto.randomBytes(bytes).toString('base64url');
const MAX_PENDING_TOTAL = 5; // pending pairing requests across all origins

function timingSafeEqualHex(a, b) {
  const ba = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

/** Matches an origin against an allow-list entry (exact, or https://*.example.com). */
function originMatches(pattern, origin) {
  if (pattern === origin) return true;
  const m = /^(https?):\/\/\*\.(.+)$/i.exec(pattern);
  if (!m) return false;
  try {
    const u = new URL(origin);
    return u.protocol === `${m[1].toLowerCase()}:` && u.host.toLowerCase().endsWith(`.${m[2].toLowerCase()}`);
  } catch {
    return false;
  }
}

/**
 * Pairing and API tokens.
 *
 * A browser origin pairs by asking for a code (printed by the agent on the
 * user's machine) and typing it back. The resulting token is bound to that
 * origin: it is rejected when presented from any other Origin.
 * Server/CLI tokens (origin null) are rejected when sent with any Origin header,
 * so they cannot be abused from a web page.
 * Only SHA-256 hashes of tokens are stored.
 */
class Auth {
  constructor(config, logger) {
    this.config = config;
    this.logger = logger;
    this.pending = new Map(); // pairingId -> { origin, clientName, codeHash, expiresAt, attempts }
  }

  get tokens() {
    return this.config.data.tokens;
  }

  isOriginAllowedToPair(origin) {
    const allowed = this.config.get('allowedOrigins');
    if (!allowed.length) return true;
    return allowed.some((p) => originMatches(p, origin));
  }

  requestPairing(origin, clientName) {
    const limits = this.config.get('limits');
    const now = Date.now();
    for (const [id, p] of this.pending) if (p.expiresAt < now) this.pending.delete(id);
    const forOrigin = [...this.pending.values()].filter((p) => p.origin === origin).length;
    // Each request shows a desktop notification, so many origins (e.g. one site's
    // subdomains) must not be able to flood the user: cap the total as well.
    if (forOrigin >= 3 || this.pending.size >= MAX_PENDING_TOTAL) {
      const err = new Error('Too many pending pairing requests. Wait and try again.');
      err.code = 'RATE_LIMITED';
      err.status = 429;
      throw err;
    }
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    const pairingId = randomId();
    this.pending.set(pairingId, {
      origin,
      clientName: clientName || origin,
      codeHash: sha256(`${pairingId}:${code}`),
      expiresAt: now + limits.pairingCodeTtlSeconds * 1000,
      attempts: 0,
    });
    return { pairingId, code, expiresIn: limits.pairingCodeTtlSeconds };
  }

  confirmPairing(origin, pairingId, code) {
    const p = this.pending.get(String(pairingId));
    const fail = (message, status = 403, errCode = 'PAIRING_FAILED') => {
      const err = new Error(message);
      err.code = errCode;
      err.status = status;
      return err;
    };
    if (!p || p.expiresAt < Date.now()) {
      this.pending.delete(String(pairingId));
      throw fail('The pairing request expired. Start again.', 410, 'PAIRING_EXPIRED');
    }
    if (p.origin !== origin) throw fail('Origin mismatch.');
    p.attempts += 1;
    const ok = typeof code === 'string' && timingSafeEqualHex(p.codeHash, sha256(`${pairingId}:${code.replace(/\s+/g, '')}`));
    if (!ok) {
      if (p.attempts >= this.config.get('limits').pairingMaxAttempts) this.pending.delete(String(pairingId));
      throw fail('Wrong pairing code.');
    }
    this.pending.delete(String(pairingId));
    return this.createToken({ name: p.clientName, origin });
  }

  createToken({ name, origin = null }) {
    const token = `sbt_${crypto.randomBytes(32).toString('base64url')}`;
    const record = {
      id: randomId(6),
      name: String(name || 'client').slice(0, 100),
      origin,
      hash: sha256(token),
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
    };
    this.tokens.push(record);
    this.config.save();
    this.logger.info('token.created', { id: record.id, name: record.name, origin });
    return { token, id: record.id };
  }

  revoke(id) {
    const before = this.tokens.length;
    this.config.data.tokens = this.tokens.filter((t) => t.id !== id);
    if (this.tokens.length !== before) this.config.save();
    return this.tokens.length !== before;
  }

  /** Returns the token record for a request, or null. */
  authenticate(authorization, origin) {
    const m = /^Bearer\s+(sbt_[A-Za-z0-9_-]{20,})$/.exec(authorization || '');
    if (!m) return null;
    const hash = sha256(m[1]);
    const record = this.tokens.find((t) => timingSafeEqualHex(t.hash, hash));
    if (!record) return null;
    if (record.origin === null ? origin !== undefined : record.origin !== origin) return null;
    if (!record.lastUsedAt || Date.now() - Date.parse(record.lastUsedAt) > 60_000) {
      record.lastUsedAt = new Date().toISOString();
      try {
        this.config.save();
      } catch {
        /* non-fatal */
      }
    }
    return record;
  }
}

module.exports = { Auth, originMatches, sha256, randomId };
