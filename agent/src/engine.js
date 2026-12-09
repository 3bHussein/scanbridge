'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const naps2 = require('./naps2');
const output = require('./output');
const opts = require('./options');
const imagemeta = require('./imagemeta');

const MIME = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  gif: 'image/gif',
};

/** Options that make sense when scanning pages into an editable session. */
const SESSION_SCAN_KEYS = new Set([
  'driver', 'device', 'source', 'pageSize', 'dpi', 'bitDepth', 'deskew', 'rotate', 'number', 'delay', 'firstNow',
  'interleave', 'altInterleave', 'deinterleave', 'altDeinterleave', 'reverse', 'noProfile', 'profile', 'jpegQuality',
]);

const id = () => crypto.randomBytes(12).toString('base64url');

function agentError(message, code, status = 400) {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  return err;
}

/** Detects a file type from its first bytes; client names and MIME types are not trusted. */
function sniff(buffer) {
  const b = buffer.subarray(0, 16);
  const s = b.toString('latin1');
  if (s.startsWith('%PDF-')) return 'pdf';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (s.startsWith('\x89PNG\r\n\x1a\n')) return 'png';
  if (s.startsWith('II*\x00') || s.startsWith('MM\x00*')) return 'tiff';
  if (s.startsWith('GIF87a') || s.startsWith('GIF89a')) return 'gif';
  if (s.startsWith('BM')) return 'bmp';
  return null;
}

class Queue {
  constructor(concurrency) {
    this.concurrency = concurrency;
    this.running = 0;
    this.items = [];
  }

  push(job, task) {
    this.items.push({ job, task });
    this.next();
  }

  remove(job) {
    const i = this.items.findIndex((x) => x.job === job);
    if (i >= 0) this.items.splice(i, 1);
    return i >= 0;
  }

  next() {
    while (this.running < this.concurrency && this.items.length) {
      const { task } = this.items.shift();
      this.running += 1;
      Promise.resolve()
        .then(task)
        .catch(() => {})
        .finally(() => {
          this.running -= 1;
          this.next();
        });
    }
  }
}

class Engine {
  constructor({ spec, config, logger, platform, command }) {
    this.spec = spec;
    this.config = config;
    this.logger = logger;
    this.platform = platform;
    this.command = command;
    this.jobs = new Map();
    this.sessions = new Map();
    this.uploads = new Map();
    this.deviceCache = new Map();
    this.scanQueue = new Queue(1); // one scanner operation at a time
    this.convertQueue = new Queue(config.get('limits').convertConcurrency);
    const base = config.get('tempDir') || os.tmpdir();
    this.root = fs.mkdtempSync(path.join(base, 'scanbridge-agent-'));
    fs.chmodSync(this.root, 0o700);
    this.naps2Info = { found: Boolean(command), version: null };
    this.sweeper = setInterval(() => this.sweep(), 60_000);
    this.sweeper.unref();
  }

  get limits() {
    return this.config.get('limits');
  }

  async init() {
    if (!this.command) return;
    try {
      const r = await naps2.run(this.command, ['--version'], { timeoutMs: 60_000 }).promise;
      const m = /NAPS2(?:\.Console)?\s+v?(\d+\.\d+(?:\.\d+)?)/i.exec(r.stdout + r.stderr);
      this.naps2Info.version = m ? m[1] : null;
    } catch (e) {
      this.naps2Info = { found: false, version: null };
      this.logger.warn('naps2.unavailable', { error: e.message });
    }
  }

  async shutdown() {
    clearInterval(this.sweeper);
    for (const job of this.jobs.values()) job.handle?.cancel();
    await fsp.rm(this.root, { recursive: true, force: true });
  }

  requireNaps2() {
    if (!this.command || !this.naps2Info.found) {
      throw agentError('NAPS2 was not found on this computer. Install it from https://www.naps2.com.', 'NAPS2_NOT_FOUND', 503);
    }
  }

  capabilities() {
    const features = this.config.get('features');
    return {
      platform: this.platform,
      drivers: this.spec.drivers(this.platform),
      defaultDriver: this.spec.defaultDriver(this.platform),
      formats: Object.keys(this.spec.outputFormats),
      importExtensions: this.spec.importExtensions,
      pageSizes: this.spec.pageSizes,
      naps2: this.naps2Info,
      features,
      limits: {
        maxUploadBytes: this.limits.maxUploadBytes,
        maxPagesPerSession: this.limits.maxPagesPerSession,
      },
      options: this.spec.options
        .filter((o) => o.agent === 'allow' || (o.agent === 'config' && features[o.capability]))
        .map(({ key, type, values, min, max, maxLength, group, description }) => ({ key, type, values, min, max, maxLength, group, description })),
    };
  }

  // ---------------------------------------------------------------- devices

  async devices(driver) {
    this.requireNaps2();
    opts.validate(this.spec, { driver });
    const cached = this.deviceCache.get(driver);
    if (cached && cached.at > Date.now() - 10_000) return cached.devices;
    const r = await naps2.run(this.command, ['--listdevices', `--driver=${driver}`], { timeoutMs: 60_000 }).promise;
    if (r.timedOut) {
      // Network discovery (eSCL) can stall; report no devices rather than an error.
      this.logger.warn('devices.timeout', { driver });
      return [];
    }
    const err = output.error(this.spec, r.stdout + '\n' + r.stderr, r.exitCode);
    if (err) throw agentError(err.message, err.code, 422);
    const devices = output.deviceNames(r.stdout).map((name) => ({ name, driver }));
    this.deviceCache.set(driver, { at: Date.now(), devices });
    return devices;
  }

  // ---------------------------------------------------------------- uploads

  async addUpload(owner, buffer, filename) {
    const ext = sniff(buffer);
    if (!ext || !this.spec.importExtensions.includes(ext)) {
      throw agentError(`Unsupported file type. Allowed: ${this.spec.importExtensions.join(', ')}.`, 'TYPE_NOT_ALLOWED', 415);
    }
    const uploadId = id();
    const dir = path.join(this.root, 'uploads');
    await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, `${uploadId}.${ext}`);
    await fsp.writeFile(file, buffer, { mode: 0o600 });
    const name = String(filename || `upload.${ext}`).replace(/[^\p{L}\p{N} ._()-]/gu, '_').slice(0, 120);
    const upload = { id: uploadId, owner: owner.id, file, ext, name, size: buffer.length, createdAt: Date.now() };
    this.uploads.set(uploadId, upload);
    return upload;
  }

  getUpload(owner, uploadId) {
    const u = this.uploads.get(String(uploadId));
    if (!u || u.owner !== owner.id) throw agentError('Upload not found.', 'NOT_FOUND', 404);
    return u;
  }

  // ---------------------------------------------------------------- jobs

  newJob(owner, kind) {
    const active = [...this.jobs.values()].filter((j) => j.owner === owner.id && !j.finishedAt).length;
    if (active >= this.limits.maxJobsPerClient) throw agentError('Too many active jobs.', 'RATE_LIMITED', 429);
    const job = {
      id: id(),
      owner: owner.id,
      kind,
      status: 'queued',
      events: [],
      error: null,
      files: [],
      result: null,
      dir: path.join(this.root, 'jobs', id()),
      createdAt: Date.now(),
      startedAt: null,
      finishedAt: null,
      handle: null,
      cancelled: false,
      listeners: new Set(),
    };
    fs.mkdirSync(path.join(job.dir, 'out'), { recursive: true, mode: 0o700 });
    this.jobs.set(job.id, job);
    this.emit(job, { type: 'job.queued', message: 'Queued' });
    return job;
  }

  getJob(owner, jobId) {
    const job = this.jobs.get(String(jobId));
    if (!job || job.owner !== owner.id) throw agentError('Job not found.', 'NOT_FOUND', 404);
    return job;
  }

  emit(job, event) {
    const e = { seq: job.events.length, at: new Date().toISOString(), current: null, total: null, ...event };
    job.events.push(e);
    for (const l of job.listeners) l(e);
  }

  publicJob(job, since = 0) {
    return {
      id: job.id,
      kind: job.kind,
      status: job.status,
      createdAt: new Date(job.createdAt).toISOString(),
      startedAt: job.startedAt ? new Date(job.startedAt).toISOString() : null,
      finishedAt: job.finishedAt ? new Date(job.finishedAt).toISOString() : null,
      events: job.events.slice(Math.max(0, Number(since) || 0)),
      error: job.error,
      files: job.files.map(({ index, name, mimeType, size }) => ({ index, name, mimeType, size })),
      result: job.result,
    };
  }

  cancel(owner, jobId) {
    const job = this.getJob(owner, jobId);
    if (job.finishedAt) {
      this.deleteJob(job);
      return { deleted: true };
    }
    job.cancelled = true;
    if (job.status === 'queued') {
      this.scanQueue.remove(job) || this.convertQueue.remove(job);
      this.finish(job, 'cancelled');
    } else {
      job.handle?.cancel();
    }
    return { cancelled: true };
  }

  deleteJob(job) {
    this.jobs.delete(job.id);
    fs.rm(job.dir, { recursive: true, force: true }, () => {});
  }

  finish(job, status, error = null) {
    if (job.finishedAt) return;
    job.status = status;
    job.error = error;
    job.finishedAt = Date.now();
    this.emit(job, {
      type: `job.${status}`,
      message: status === 'completed' ? 'Done' : status === 'cancelled' ? 'Cancelled' : error?.message || 'Failed',
      code: error?.code,
    });
    this.logger.info('job.finished', { job: job.id, kind: job.kind, status, code: error?.code, ms: job.finishedAt - job.createdAt });
  }

  /** Runs NAPS2 for a job and returns produced files (throws on failure). */
  async execNaps2(job, args, timeoutMs) {
    if (job.cancelled) throw agentError('Cancelled.', 'CANCELLED', 409);
    this.logger.debug('naps2.exec', { job: job.id, args: args.map((a) => (/^--(importpassword|encryptconfig)=/.test(a) ? a.split('=')[0] + '=***' : a)) });
    job.handle = naps2.run(this.command, args, {
      timeoutMs,
      onLine: (line) => {
        const p = output.progress(this.spec, line);
        if (p) this.emit(job, p);
      },
    });
    const r = await job.handle.promise;
    job.handle = null;
    if (r.cancelled || job.cancelled) throw agentError('Cancelled.', 'CANCELLED', 409);
    if (r.timedOut) throw agentError('NAPS2 did not finish in time.', 'TIMEOUT', 504);
    const err = output.error(this.spec, r.stdout + '\n' + r.stderr, r.exitCode);
    if (err) throw agentError(err.message, err.code, 422);
  }

  async collect(dir) {
    const names = (await fsp.readdir(dir, { withFileTypes: true })).filter((d) => d.isFile()).map((d) => d.name);
    names.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    return Promise.all(
      names.map(async (name, index) => {
        const file = path.join(dir, name);
        const ext = path.extname(name).slice(1).toLowerCase();
        return { index, name, file, mimeType: MIME[ext] || 'application/octet-stream', size: (await fsp.stat(file)).size };
      }),
    );
  }

  /**
   * Prepares canonical options -> argv for a job. Handles format, filename,
   * encryption config file and imports.
   */
  prepare(job, normalized, importPaths) {
    const format = normalized.format || 'pdf';
    const info = this.spec.outputFormat(format);
    if (!info) throw new opts.ValidationError({ format: 'Unsupported format.' });
    const canonical = { ...normalized.options };
    canonical.output = path.join(job.dir, 'out', `${opts.baseName(normalized.filename)}.${info.extension}`);
    canonical.verbose = true;
    canonical.force = true;
    if (normalized.encryption) {
      const file = path.join(job.dir, 'encryption.xml');
      fs.writeFileSync(file, opts.encryptionXml(normalized.encryption), { mode: 0o600 });
      canonical.encryptConfig = file;
    }
    if (importPaths.length) {
      canonical.import = importPaths.join(';');
      if (canonical.number === undefined) canonical.number = 0;
    }
    opts.validate(this.spec, canonical);
    return opts.build(this.spec, canonical);
  }

  isScan(normalized, imports) {
    const n = normalized.options.number;
    return n === undefined ? imports.length === 0 : Number(n) > 0;
  }

  enqueue(job, scanning, work) {
    const queue = scanning ? this.scanQueue : this.convertQueue;
    queue.push(job, async () => {
      if (job.cancelled || job.finishedAt) return;
      job.status = 'running';
      job.startedAt = Date.now();
      this.emit(job, { type: 'job.started', message: scanning ? 'Scanning' : 'Processing' });
      try {
        await work();
        this.finish(job, 'completed');
      } catch (e) {
        if (e.code === 'CANCELLED') this.finish(job, 'cancelled');
        else this.finish(job, 'failed', { code: e.code || 'INTERNAL_ERROR', message: e.code ? e.message : 'Internal error.', errors: e.errors });
        if (!e.code) this.logger.error('job.crashed', { job: job.id, error: e.stack });
      }
    });
  }

  /** Generic scan/import/convert job (PHP AgentTransport and JS client.run()). */
  createRunJob(owner, body) {
    this.requireNaps2();
    const normalized = opts.normalize(this.spec, body.options || {});
    opts.checkPolicy(this.spec, normalized.options, this.config.get('features'));
    const imports = (body.imports || []).map((imp) => {
      const u = this.getUpload(owner, imp.upload);
      if (imp.slice !== undefined && !/^\[-?\d*(:-?\d*)?\]$/.test(String(imp.slice))) {
        throw new opts.ValidationError({ slice: 'Use slice notation such as [0], [:2], [2:] or [-1].' });
      }
      return u.file + (imp.slice || '');
    });
    if (!normalized.options.driver && !normalized.options.profile && this.isScan(normalized, imports)) {
      normalized.options.driver = this.spec.defaultDriver(this.platform);
    }
    const job = this.newJob(owner, 'run');
    try {
      const args = this.prepare(job, normalized, imports);
      const scanning = this.isScan(normalized, imports);
      const timeout = (scanning ? this.limits.scanTimeoutSeconds : this.limits.convertTimeoutSeconds) * 1000;
      this.enqueue(job, scanning, async () => {
        await this.execNaps2(job, args, timeout);
        job.files = await this.collect(path.join(job.dir, 'out'));
        if (!job.files.length && !normalized.options.email && !normalized.options.autosave) {
          throw agentError('NAPS2 finished without producing a file.', 'NO_OUTPUT', 422);
        }
      });
    } catch (e) {
      this.deleteJob(job);
      throw e;
    }
    return job;
  }

  createInstallJob(owner, component) {
    this.requireNaps2();
    if (!this.config.get('features').install) {
      throw agentError('Installing components is disabled in the agent configuration (features.install).', 'POLICY_VIOLATION', 403);
    }
    opts.validate(this.spec, { install: component });
    const job = this.newJob(owner, 'install');
    this.enqueue(job, false, () => this.execNaps2(job, [`--install=${component}`], 30 * 60 * 1000));
    return job;
  }

  // ---------------------------------------------------------------- sessions

  createSession(owner) {
    const count = [...this.sessions.values()].filter((s) => s.owner === owner.id).length;
    if (count >= this.limits.maxSessionsPerClient) throw agentError('Too many open sessions.', 'RATE_LIMITED', 429);
    const s = { id: id(), owner: owner.id, dir: path.join(this.root, 'sessions', id()), pages: [], touchedAt: Date.now(), createdAt: Date.now() };
    fs.mkdirSync(s.dir, { recursive: true, mode: 0o700 });
    this.sessions.set(s.id, s);
    return s;
  }

  getSession(owner, sessionId) {
    const s = this.sessions.get(String(sessionId));
    if (!s || s.owner !== owner.id) throw agentError('Session not found.', 'NOT_FOUND', 404);
    s.touchedAt = Date.now();
    return s;
  }

  publicSession(s) {
    return {
      id: s.id,
      pages: s.pages.map(({ id: pid, rotation, mimeType, size, origin, original, version }) => ({
        id: pid,
        rotation,
        mimeType,
        size,
        origin,
        edited: Boolean(original),
        version: version || 0,
      })),
    };
  }

  deleteSession(owner, sessionId) {
    const s = this.getSession(owner, sessionId);
    this.sessions.delete(s.id);
    fs.rm(s.dir, { recursive: true, force: true }, () => {});
  }

  async addPages(session, files, origin) {
    if (session.pages.length + files.length > this.limits.maxPagesPerSession) {
      throw agentError(`A session can hold at most ${this.limits.maxPagesPerSession} pages.`, 'TOO_MANY_PAGES', 413);
    }
    const added = [];
    for (const f of files) {
      const pid = id();
      const ext = path.extname(f.file).slice(1).toLowerCase();
      const target = path.join(session.dir, `${pid}.${ext}`);
      await fsp.rename(f.file, target).catch(async () => {
        await fsp.copyFile(f.file, target);
      });
      const page = { id: pid, file: target, rotation: 0, mimeType: MIME[ext], size: f.size, origin };
      session.pages.push(page);
      added.push(page.id);
    }
    return added;
  }

  sessionScan(owner, sessionId, options) {
    this.requireNaps2();
    const s = this.getSession(owner, sessionId);
    const normalized = opts.normalize(this.spec, options || {});
    opts.checkPolicy(this.spec, normalized.options, this.config.get('features'));
    for (const k of Object.keys(normalized.options)) if (!SESSION_SCAN_KEYS.has(k)) delete normalized.options[k];
    if (!normalized.options.driver && !normalized.options.profile) normalized.options.driver = this.spec.defaultDriver(this.platform);
    if (normalized.options.number === undefined) normalized.options.number = 1;
    const bw = normalized.options.bitDepth === 'bw';
    normalized.format = bw ? 'png' : 'jpg';
    if (!bw && normalized.options.jpegQuality === undefined) normalized.options.jpegQuality = 92;
    normalized.filename = 'page';
    normalized.encryption = null;

    const job = this.newJob(owner, 'session.scan');
    let args;
    try {
      args = this.prepare(job, normalized, []);
    } catch (e) {
      this.deleteJob(job);
      throw e;
    }
    this.enqueue(job, true, async () => {
      await this.execNaps2(job, args, this.limits.scanTimeoutSeconds * 1000);
      const files = await this.collect(path.join(job.dir, 'out'));
      if (!files.length) throw agentError('No pages were scanned.', 'NO_PAGES', 422);
      const pages = await this.addPages(this.getSession(owner, sessionId), files, 'scan');
      job.result = { pages };
    });
    return job;
  }

  sessionImport(owner, sessionId, upload, { password, slice } = {}) {
    const s = this.getSession(owner, sessionId);
    if (slice !== undefined && slice !== null && !/^\[-?\d*(:-?\d*)?\]$/.test(String(slice))) {
      throw new opts.ValidationError({ slice: 'Use slice notation such as [0], [:2], [2:] or [-1].' });
    }
    const job = this.newJob(owner, 'session.import');
    const direct = ['jpg', 'png'].includes(upload.ext) && !slice;
    if (!direct) this.requireNaps2();
    this.enqueue(job, false, async () => {
      let files;
      if (direct) {
        const target = path.join(job.dir, 'out', `page.${upload.ext}`);
        await fsp.copyFile(upload.file, target);
        files = await this.collect(path.join(job.dir, 'out'));
      } else {
        const canonical = { number: 0, jpegQuality: 92 };
        if (password) canonical.importPassword = String(password);
        const args = this.prepare(job, { options: canonical, format: upload.ext === 'bmp' ? 'png' : 'jpg', filename: 'page' }, [upload.file + (slice || '')]);
        await this.execNaps2(job, args, this.limits.convertTimeoutSeconds * 1000);
        files = await this.collect(path.join(job.dir, 'out'));
      }
      if (!files.length) throw agentError('The file contained no pages.', 'NO_PAGES', 422);
      const pages = await this.addPages(s, files, 'import');
      job.result = { pages };
    });
    return job;
  }

  /** Reorders, rotates and removes pages: pages = [{ id, rotation }] in the new order. */
  updatePages(owner, sessionId, pages) {
    const s = this.getSession(owner, sessionId);
    if (!Array.isArray(pages)) throw new opts.ValidationError({ pages: 'Must be an array.' });
    const byId = new Map(s.pages.map((p) => [p.id, p]));
    const seen = new Set();
    const next = pages.map((p, i) => {
      const page = byId.get(p && p.id);
      if (!page || seen.has(page.id)) throw new opts.ValidationError({ [`pages.${i}`]: 'Unknown or duplicate page.' });
      const rotation = (((Number(p.rotation) || 0) % 360) + 360) % 360;
      if (![0, 90, 180, 270].includes(rotation)) throw new opts.ValidationError({ [`pages.${i}.rotation`]: 'Use 0, 90, 180 or 270.' });
      seen.add(page.id);
      page.rotation = rotation;
      return page;
    });
    for (const p of s.pages) {
      if (seen.has(p.id)) continue;
      fs.rm(p.file, { force: true }, () => {});
      if (p.original) fs.rm(p.original.file, { force: true }, () => {});
    }
    s.pages = next;
    return s;
  }

  /**
   * Replaces a page's image with an edited version (JPEG or PNG). The edit already
   * contains any rotation, so the page rotation is reset. The DPI of the original
   * page is copied onto the new image so exported page sizes stay correct. The
   * original is kept so the edits can be undone.
   */
  async replacePageImage(owner, sessionId, pageId, buffer) {
    const s = this.getSession(owner, sessionId);
    const page = this.getPage(owner, sessionId, pageId);
    const ext = sniff(buffer);
    if (ext !== 'jpg' && ext !== 'png') throw agentError('Edited pages must be JPEG or PNG images.', 'TYPE_NOT_ALLOWED', 415);
    const source = page.original ? page.original.file : page.file;
    const dpi = imagemeta.readDpi(await fsp.readFile(source));
    const data = dpi ? imagemeta.setDpi(buffer, dpi) : buffer;
    page.version = (page.version || 0) + 1;
    const target = path.join(s.dir, `${page.id}.v${page.version}.${ext}`);
    await fsp.writeFile(target, data, { mode: 0o600 });
    if (page.original) {
      fs.rm(page.file, { force: true }, () => {});
    } else {
      page.original = { file: page.file, mimeType: page.mimeType, size: page.size, rotation: page.rotation };
    }
    Object.assign(page, { file: target, mimeType: MIME[ext], size: data.length, rotation: 0 });
    return s;
  }

  /** Restores the page as it was before any edit. */
  async revertPage(owner, sessionId, pageId) {
    const s = this.getSession(owner, sessionId);
    const page = this.getPage(owner, sessionId, pageId);
    if (!page.original) return s;
    fs.rm(page.file, { force: true }, () => {});
    Object.assign(page, page.original);
    delete page.original;
    page.version = (page.version || 0) + 1;
    return s;
  }

  getPage(owner, sessionId, pageId) {
    const s = this.getSession(owner, sessionId);
    const page = s.pages.find((p) => p.id === pageId);
    if (!page) throw agentError('Page not found.', 'NOT_FOUND', 404);
    return page;
  }

  sessionExport(owner, sessionId, options) {
    this.requireNaps2();
    const s = this.getSession(owner, sessionId);
    if (!s.pages.length) throw agentError('The session has no pages.', 'NO_PAGES', 422);
    const normalized = opts.normalize(this.spec, options || {});
    opts.checkPolicy(this.spec, normalized.options, this.config.get('features'));
    for (const k of ['driver', 'device', 'source', 'pageSize', 'dpi', 'bitDepth', 'delay', 'firstNow', 'profile']) delete normalized.options[k];
    normalized.options.number = 0;
    const pages = s.pages.map((p) => ({ ...p }));
    const job = this.newJob(owner, 'session.export');
    let args;
    try {
      // Validate now; real import paths are filled in after rotation.
      args = this.prepare(job, normalized, pages.map((p) => p.file));
    } catch (e) {
      this.deleteJob(job);
      throw e;
    }
    this.enqueue(job, false, async () => {
      const rotDir = path.join(job.dir, 'rotated');
      await fsp.mkdir(rotDir, { recursive: true, mode: 0o700 });
      const files = [];
      for (const [i, p] of pages.entries()) {
        if (!p.rotation) {
          files.push(p.file);
          continue;
        }
        const ext = path.extname(p.file).slice(1);
        const target = path.join(rotDir, `r${i}.${ext}`);
        this.emit(job, { type: 'export.rotate', message: `Rotating page ${i + 1}`, current: i + 1, total: pages.length });
        await this.execNaps2(
          job,
          opts.build(this.spec, { import: p.file, number: 0, rotate: p.rotation, jpegQuality: 95, output: target, force: true, noProfile: true }),
          this.limits.convertTimeoutSeconds * 1000,
        );
        files.push(target);
      }
      args = this.prepare(job, normalized, files);
      await this.execNaps2(job, args, this.limits.convertTimeoutSeconds * 1000);
      job.files = await this.collect(path.join(job.dir, 'out'));
      if (!job.files.length && !normalized.options.email) throw agentError('NAPS2 finished without producing a file.', 'NO_OUTPUT', 422);
    });
    return job;
  }

  // ---------------------------------------------------------------- cleanup

  sweep(now = Date.now()) {
    const { jobTtlSeconds, sessionTtlSeconds } = this.limits;
    for (const job of this.jobs.values()) {
      if (job.finishedAt && now - job.finishedAt > jobTtlSeconds * 1000) this.deleteJob(job);
    }
    for (const s of this.sessions.values()) {
      if (now - s.touchedAt > sessionTtlSeconds * 1000) {
        this.sessions.delete(s.id);
        fs.rm(s.dir, { recursive: true, force: true }, () => {});
      }
    }
    for (const u of this.uploads.values()) {
      if (now - u.createdAt > jobTtlSeconds * 1000) {
        this.uploads.delete(u.id);
        fs.rm(u.file, { force: true }, () => {});
      }
    }
  }
}

module.exports = { Engine, sniff, MIME, agentError };
