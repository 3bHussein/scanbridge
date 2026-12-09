/**
 * ScanBridge browser SDK — talks to the local ScanBridge agent.
 * Zero dependencies, ES module, works in every modern browser.
 *
 *   import { ScanBridgeClient } from './scanbridge.js';
 *   const client = new ScanBridgeClient();
 *   if (!(await client.status()).paired) { ... pairing ... }
 *   const session = await client.createSession();
 *   await session.scan({ driver: 'wia', dpi: 300 }, { onProgress: e => console.log(e.message) });
 *   const result = await session.export({ format: 'pdf', ocr: 'eng' });
 *   await uploadFiles('/upload.php', result.files, { csrfToken });
 */

import { editImage, normalizeEdits } from './scanbridge-edit.js';

export { editImage, normalizeEdits, defaultEdits, isIdentity, outputSize } from './scanbridge-edit.js';

export const DEFAULT_AGENT_URL = 'http://127.0.0.1:17821';
export const VERSION = '1.0.0';

export class ScanBridgeError extends Error {
  constructor(message, { code = 'SCANBRIDGE_ERROR', status = 0, errors = null } = {}) {
    super(message);
    this.name = 'ScanBridgeError';
    this.code = code;
    this.status = status;
    this.errors = errors;
  }
}

const memoryStorage = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};

/**
 * Removes trailing "/" characters. A loop instead of /\/+$/, which backtracks
 * quadratically on long runs of slashes (CodeQL js/polynomial-redos).
 */
export function trimTrailingSlashes(s) {
  let end = s.length;
  while (end > 0 && s.charCodeAt(end - 1) === 47) end--;
  return s.slice(0, end);
}

function defaultStorage() {
  try {
    const s = globalThis.localStorage;
    s.setItem('__sb', '1');
    s.removeItem('__sb');
    return s;
  } catch {
    return memoryStorage();
  }
}

/** A file produced by the agent (lazy download). */
export class ResultFile {
  constructor(client, jobId, info) {
    this.client = client;
    this.jobId = jobId;
    this.index = info.index;
    this.name = info.name;
    this.mimeType = info.mimeType;
    this.size = info.size;
    this._blob = null;
  }

  async blob() {
    if (!this._blob) {
      const res = await this.client._fetch(`/v1/jobs/${encodeURIComponent(this.jobId)}/files/${this.index}`);
      this._blob = new Blob([await res.arrayBuffer()], { type: this.mimeType });
    }
    return this._blob;
  }

  async file() {
    return new File([await this.blob()], this.name, { type: this.mimeType });
  }

  /** Triggers a browser download. */
  async download(name = this.name) {
    const url = URL.createObjectURL(await this.blob());
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
}

export class ScanResult {
  constructor(client, job) {
    this.job = job;
    this.files = (job.files || []).map((f) => new ResultFile(client, job.id, f));
  }

  get file() {
    return this.files[0];
  }
}

export class ScanBridgeClient extends EventTarget {
  /**
   * @param {object} [o]
   * @param {string} [o.agentUrl]   default http://127.0.0.1:17821
   * @param {Storage} [o.storage]   where the pairing token is kept (default localStorage)
   * @param {string} [o.clientName] shown on the agent's pairing prompt
   * @param {string} [o.token]      use an existing token instead of pairing
   */
  constructor({ agentUrl = DEFAULT_AGENT_URL, storage = defaultStorage(), clientName, token } = {}) {
    super();
    this.agentUrl = trimTrailingSlashes(String(agentUrl));
    this.storage = storage;
    this.storageKey = `scanbridge.token:${this.agentUrl}`;
    this.clientName = clientName || (typeof document !== 'undefined' ? document.title : '') || 'Web app';
    if (token) this.storage.setItem(this.storageKey, token);
  }

  get token() {
    return this.storage.getItem(this.storageKey);
  }

  isPaired() {
    return Boolean(this.token);
  }

  async _fetch(path, { method = 'GET', json, body, headers = {}, signal, auth = true } = {}) {
    const h = { ...headers };
    if (auth && this.token) h.Authorization = `Bearer ${this.token}`;
    if (json !== undefined) {
      h['Content-Type'] = 'application/json';
      body = JSON.stringify(json);
    }
    let res;
    try {
      res = await fetch(this.agentUrl + path, { method, headers: h, body, signal, mode: 'cors', credentials: 'omit', cache: 'no-store' });
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      throw new ScanBridgeError('The ScanBridge agent is not running on this computer.', { code: 'AGENT_UNREACHABLE' });
    }
    if (!res.ok) {
      let data = {};
      try {
        data = await res.json();
      } catch {
        /* not JSON */
      }
      const err = new ScanBridgeError(data.error?.message || `Agent error (${res.status})`, {
        code: data.error?.code || 'AGENT_ERROR',
        status: res.status,
        errors: data.error?.errors || null,
      });
      if (res.status === 401 && auth) {
        this.storage.removeItem(this.storageKey);
        this.dispatchEvent(new CustomEvent('unpaired'));
      }
      throw err;
    }
    return res;
  }

  async _json(path, opts) {
    return (await this._fetch(path, opts)).json();
  }

  /** Never throws: { reachable, paired, version, naps2, platform }. */
  async status({ timeout = 2500 } = {}) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeout);
    try {
      const s = await this._json('/v1/status', { signal: ctrl.signal });
      return { reachable: true, ...s };
    } catch (e) {
      return { reachable: false, paired: false, error: e.code || 'AGENT_UNREACHABLE' };
    } finally {
      clearTimeout(t);
    }
  }

  /** Asks the agent to show a pairing code on the user's computer. */
  async requestPairing() {
    return this._json('/v1/pair/request', { method: 'POST', json: { clientName: this.clientName }, auth: false });
  }

  async confirmPairing(pairingId, code) {
    const { token } = await this._json('/v1/pair/confirm', { method: 'POST', json: { pairingId, code: String(code) }, auth: false });
    this.storage.setItem(this.storageKey, token);
    this.dispatchEvent(new CustomEvent('paired'));
    return true;
  }

  async unpair() {
    try {
      await this._fetch('/v1/pair', { method: 'DELETE' });
    } finally {
      this.storage.removeItem(this.storageKey);
      this.dispatchEvent(new CustomEvent('unpaired'));
    }
  }

  async capabilities() {
    return this._json('/v1/capabilities');
  }

  /** @returns {Promise<Array<{name: string, driver: string}>>} */
  async devices(driver) {
    const q = driver ? `?driver=${encodeURIComponent(driver)}` : '';
    return (await this._json(`/v1/devices${q}`)).devices;
  }

  /** Scans straight to a document (no page editing). */
  async scan(options = {}, { onProgress, signal } = {}) {
    const { job } = await this._json('/v1/jobs', { method: 'POST', json: { options }, signal });
    return new ScanResult(this, await this.waitForJob(job, { onProgress, signal }));
  }

  /**
   * Imports/merges/converts files: run({ files: [File, ...], options: { format: 'pdf' } }).
   * Each entry may be a File/Blob or { file, slice: '[0]' }.
   */
  async run({ files = [], options = {} } = {}, { onProgress, signal } = {}) {
    const imports = [];
    for (const entry of files) {
      const file = entry instanceof Blob ? entry : entry.file;
      const up = await this.upload(file, { signal });
      imports.push(entry.slice ? { upload: up.id, slice: entry.slice } : { upload: up.id });
    }
    const { job } = await this._json('/v1/jobs', { method: 'POST', json: { options, imports }, signal });
    return new ScanResult(this, await this.waitForJob(job, { onProgress, signal }));
  }

  async upload(file, { signal } = {}) {
    const res = await this._fetch('/v1/uploads', {
      method: 'POST',
      body: file,
      headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name || 'upload') },
      signal,
    });
    return res.json();
  }

  async cancel(jobId) {
    return this._json(`/v1/jobs/${encodeURIComponent(jobId)}`, { method: 'DELETE' });
  }

  /** Installs a NAPS2 component such as "ocr-eng" (agent must enable features.install). */
  async installComponent(component, { onProgress, signal } = {}) {
    const { job } = await this._json('/v1/components', { method: 'POST', json: { component }, signal });
    return this.waitForJob(job, { onProgress, signal });
  }

  async createSession() {
    const { session } = await this._json('/v1/sessions', { method: 'POST', json: {} });
    return new ScanSession(this, session);
  }

  /**
   * Follows a job until it ends, streaming progress (fetch + SSE parsing, so the
   * token stays in a header). Falls back to polling. Aborting the signal cancels the job.
   */
  async waitForJob(job, { onProgress, signal } = {}) {
    const emit = (e) => {
      onProgress?.(e);
      this.dispatchEvent(new CustomEvent('progress', { detail: { jobId: job.id, ...e } }));
    };
    const onAbort = () => this.cancel(job.id).catch(() => {});
    signal?.addEventListener('abort', onAbort, { once: true });
    let seen = 0;
    try {
      (job.events || []).forEach((e) => {
        emit(e);
        seen = e.seq + 1;
      });
      let final = isFinal(job.status) ? job : null;
      if (!final) {
        try {
          final = await this._stream(job.id, seen, signal, (e) => {
            emit(e);
            seen = e.seq + 1;
          });
        } catch (e) {
          if (signal?.aborted) throw e;
          final = null;
        }
      }
      while (!final || !isFinal(final.status)) {
        await sleep(700);
        const { job: j } = await this._json(`/v1/jobs/${encodeURIComponent(job.id)}?since=${seen}`, { signal });
        j.events.forEach((e) => {
          emit(e);
          seen = e.seq + 1;
        });
        if (isFinal(j.status)) final = j;
      }
      if (final.status === 'failed') {
        throw new ScanBridgeError(final.error?.message || 'The operation failed.', { code: final.error?.code || 'FAILED', errors: final.error?.errors });
      }
      if (final.status === 'cancelled') throw new ScanBridgeError('Cancelled.', { code: 'CANCELLED' });
      return final;
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  async _stream(jobId, since, signal, onEvent) {
    const res = await this._fetch(`/v1/jobs/${encodeURIComponent(jobId)}/events?since=${since}`, { signal, headers: { Accept: 'text/event-stream' } });
    if (!res.body?.getReader) return null;
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return null;
      buffer += value;
      let idx;
      while ((idx = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        const event = /^event: (.+)$/m.exec(block)?.[1];
        const data = /^data: (.+)$/m.exec(block)?.[1];
        if (!data) continue;
        if (event === 'end') {
          reader.cancel().catch(() => {});
          return JSON.parse(data);
        }
        onEvent(JSON.parse(data));
      }
    }
  }
}

/** An editable set of pages: scan, import, reorder, rotate, delete, then export. */
export class ScanSession {
  constructor(client, data) {
    this.client = client;
    this.id = data.id;
    this.pages = data.pages;
    this._urls = new Map();
  }

  _path(suffix = '') {
    return `/v1/sessions/${encodeURIComponent(this.id)}${suffix}`;
  }

  async refresh() {
    const { session } = await this.client._json(this._path());
    this.pages = session.pages;
    return this.pages;
  }

  /** Scans and appends pages. Returns the new page ids. */
  async scan(options = {}, { onProgress, signal } = {}) {
    const { job } = await this.client._json(this._path('/scan'), { method: 'POST', json: { options }, signal });
    const final = await this.client.waitForJob(job, { onProgress, signal });
    await this.refresh();
    return final.result?.pages || [];
  }

  /** Imports a PDF or image file and appends its pages. */
  async import(file, { password, slice, onProgress, signal } = {}) {
    const headers = { 'Content-Type': 'application/octet-stream', 'X-Filename': encodeURIComponent(file.name || 'import') };
    if (password) headers['X-Import-Password'] = encodeURIComponent(password);
    if (slice) headers['X-Import-Slice'] = slice;
    const res = await this.client._fetch(this._path('/import'), { method: 'POST', body: file, headers, signal });
    const { job } = await res.json();
    const final = await this.client.waitForJob(job, { onProgress, signal });
    await this.refresh();
    return final.result?.pages || [];
  }

  /** Replaces order/rotation; pages missing from the list are deleted. */
  async update(pages = this.pages) {
    const { session } = await this.client._json(this._path('/pages'), {
      method: 'PUT',
      json: { pages: pages.map(({ id, rotation }) => ({ id, rotation: rotation || 0 })) },
    });
    for (const id of this._urls.keys()) if (!session.pages.some((p) => p.id === id)) this._revoke(id);
    this.pages = session.pages;
    return this.pages;
  }

  rotate(pageId, degrees = 90) {
    return this.update(this.pages.map((p) => (p.id === pageId ? { ...p, rotation: (((p.rotation + degrees) % 360) + 360) % 360 } : p)));
  }

  remove(pageId) {
    return this.update(this.pages.filter((p) => p.id !== pageId));
  }

  move(fromIndex, toIndex) {
    const pages = [...this.pages];
    const [p] = pages.splice(fromIndex, 1);
    pages.splice(Math.max(0, Math.min(pages.length, toIndex)), 0, p);
    return this.update(pages);
  }

  clear() {
    return this.update([]);
  }

  /** The page image as a Blob (full resolution, without the pending rotation). */
  async pageBlob(pageId) {
    const res = await this.client._fetch(this._path(`/pages/${encodeURIComponent(pageId)}`));
    return res.blob();
  }

  /**
   * Object URL for a page image (cached per page version; revoked when the page
   * changes or is removed, or the session is closed).
   */
  async pageUrl(pageId) {
    const version = this.pages.find((p) => p.id === pageId)?.version || 0;
    const cached = this._urls.get(pageId);
    if (cached && cached.version === version) return cached.url;
    const url = URL.createObjectURL(await this.pageBlob(pageId));
    if (cached) URL.revokeObjectURL(cached.url);
    this._urls.set(pageId, { url, version });
    return url;
  }

  _revoke(id) {
    const cached = this._urls.get(id);
    if (cached) URL.revokeObjectURL(cached.url);
    this._urls.delete(id);
  }

  /**
   * Replaces a page with an edited image (JPEG or PNG Blob). The page's rotation is
   * reset, because the image is expected to contain it. The agent keeps the original
   * so revertPage() can undo all edits; its DPI is carried over to the new image.
   */
  async replacePage(pageId, image) {
    const res = await this.client._fetch(this._path(`/pages/${encodeURIComponent(pageId)}/image`), {
      method: 'PUT',
      body: image,
      headers: { 'Content-Type': image.type || 'application/octet-stream' },
    });
    this.pages = (await res.json()).session.pages;
    return this.pages;
  }

  /**
   * Applies edits (see scanbridge-edit.js: crop, angle, rotate, flipH/flipV,
   * brightness, contrast, gamma, grayscale, threshold) to a page and saves it.
   * The page's pending rotation is included automatically.
   */
  async editPage(pageId, edits) {
    const page = this.pages.find((p) => p.id === pageId);
    if (!page) throw new ScanBridgeError('Page not found.', { code: 'NOT_FOUND', status: 404 });
    const e = normalizeEdits({ ...edits, rotate: (edits.rotate || 0) + (page.rotation || 0) });
    const blob = await editImage(await this.pageBlob(pageId), e);
    return this.replacePage(pageId, blob);
  }

  /** Undoes all edits of a page (restores the scanned or imported image). */
  async revertPage(pageId) {
    const { session } = await this.client._json(this._path(`/pages/${encodeURIComponent(pageId)}/image`), { method: 'DELETE' });
    this.pages = session.pages;
    return this.pages;
  }

  /** Builds the final document(s): { format, ocr, pdf: {...}, encryption, split, filename, ... }. */
  async export(options = {}, { onProgress, signal } = {}) {
    const { job } = await this.client._json(this._path('/export'), { method: 'POST', json: { options }, signal });
    return new ScanResult(this.client, await this.client.waitForJob(job, { onProgress, signal }));
  }

  async close() {
    for (const id of [...this._urls.keys()]) this._revoke(id);
    await this.client._fetch(this._path(), { method: 'DELETE' }).catch(() => {});
  }
}

/**
 * Uploads files (Blob/File/ResultFile) to your PHP application.
 * Resolves with the parsed JSON response.
 */
export async function uploadFiles(url, files, { fieldName = 'document', csrfToken, headers = {}, fields = {}, onProgress, withCredentials = true } = {}) {
  const form = new FormData();
  const list = Array.isArray(files) ? files : [files];
  for (const [i, f] of list.entries()) {
    const file = f instanceof ResultFile ? await f.file() : f;
    form.append(list.length > 1 ? `${fieldName}[${i}]` : fieldName, file, file.name || `scan-${i + 1}`);
  }
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  if (csrfToken) form.append('_token', csrfToken);

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.withCredentials = withCredentials;
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
    if (csrfToken) xhr.setRequestHeader('X-CSRF-Token', csrfToken);
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.({ loaded: e.loaded, total: e.total });
    xhr.onerror = () => reject(new ScanBridgeError('Upload failed: network error.', { code: 'UPLOAD_FAILED' }));
    xhr.onload = () => {
      let data = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        /* not JSON */
      }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(new ScanBridgeError(data?.error?.message || data?.message || `Upload failed (${xhr.status}).`, { code: data?.error?.code || 'UPLOAD_FAILED', status: xhr.status }));
    };
    xhr.send(form);
  });
}

const isFinal = (s) => s === 'completed' || s === 'failed' || s === 'cancelled';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
