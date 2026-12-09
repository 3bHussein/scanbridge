'use strict';

const http = require('node:http');
const fs = require('node:fs');
const { ValidationError } = require('./options');
const { agentError } = require('./engine');
const { validateOrigin } = require('./config');
const { notify } = require('./notify');

const API_VERSION = 1;
const ALLOWED_HEADERS = 'Authorization, Content-Type, X-Filename, X-Import-Password, X-Import-Slice';

function send(res, status, body, extraHeaders = {}) {
  const payload = body === undefined ? '' : JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    ...extraHeaders,
  });
  res.end(payload);
}

function sendError(res, err) {
  const status = err.status || (err instanceof ValidationError ? 400 : 500);
  const body = {
    error: {
      code: err.code || 'INTERNAL_ERROR',
      message: status >= 500 && !err.code ? 'Internal error.' : err.message,
      ...(err.errors ? { errors: err.errors } : {}),
    },
  };
  send(res, status, body);
}

/** Reads a percent-encoded header (X-Filename, X-Import-Password); malformed encoding is a 400, not a crash. */
function headerText(req, name) {
  const raw = req.headers[name];
  if (raw === undefined || raw === '') return '';
  try {
    return decodeURIComponent(String(raw));
  } catch {
    throw agentError(`The ${name} header is not valid percent-encoding (use encodeURIComponent).`, 'INVALID_HEADER', 400);
  }
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'] || 0);
    if (declared > limit) {
      reject(agentError('The request body is too large.', 'PAYLOAD_TOO_LARGE', 413));
      req.resume();
      return;
    }
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(agentError('The request body is too large.', 'PAYLOAD_TOO_LARGE', 413));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req, limit) {
  const type = String(req.headers['content-type'] || '');
  if (!type.startsWith('application/json')) throw agentError('Expected application/json.', 'UNSUPPORTED_MEDIA_TYPE', 415);
  const raw = await readBody(req, limit);
  if (!raw.length) return {};
  try {
    const data = JSON.parse(raw.toString('utf8'));
    if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new Error();
    return data;
  } catch {
    throw agentError('Invalid JSON body.', 'INVALID_JSON', 400);
  }
}

/**
 * Builds the HTTP server.
 * deps: { config, auth, engine, logger, version }
 */
function createServer({ config, auth, engine, logger, version }) {
  const port = () => config.get('port');
  const allowedHosts = () => new Set([`127.0.0.1:${port()}`, `localhost:${port()}`, `[::1]:${port()}`]);

  const routes = [];
  const route = (method, pattern, handler, { public: isPublic = false } = {}) => {
    const keys = [];
    const regex = new RegExp(
      '^' +
        pattern.replace(/:(\w+)/g, (_, k) => {
          keys.push(k);
          return '([A-Za-z0-9_-]{1,64})';
        }) +
        '$',
    );
    routes.push({ method, regex, keys, handler, isPublic });
  };

  // ------------------------------------------------------------ public
  route(
    'GET',
    '/v1/status',
    (ctx) => ({
      name: 'scanbridge-agent',
      version,
      apiVersion: API_VERSION,
      paired: Boolean(ctx.client),
      platform: engine.platform,
      naps2: { found: engine.naps2Info.found, version: engine.naps2Info.version },
    }),
    { public: true },
  );

  route(
    'POST',
    '/v1/pair/request',
    async (ctx) => {
      if (!ctx.origin) throw agentError('Pairing is for browsers. Use "scanbridge-agent token create" for servers.', 'ORIGIN_REQUIRED', 400);
      if (!validateOrigin(ctx.origin)) throw agentError('Invalid Origin.', 'ORIGIN_NOT_ALLOWED', 403);
      if (!auth.isOriginAllowedToPair(ctx.origin)) throw agentError('This website is not allowed to use the scanner.', 'ORIGIN_NOT_ALLOWED', 403);
      const body = await readJson(ctx.req, 4096);
      const clientName = typeof body.clientName === 'string' ? body.clientName.replace(/[\x00-\x1F\x7F]/g, '').slice(0, 80) : '';
      const { pairingId, code, expiresIn } = auth.requestPairing(ctx.origin, clientName);
      logger.notice(
        `\n  ┌─ ScanBridge pairing request ───────────────────────\n` +
          `  │ Website: ${ctx.origin}${clientName ? ` (${clientName})` : ''}\n` +
          `  │ Code:    ${code.slice(0, 3)} ${code.slice(3)}\n` +
          `  │ Only enter this code if you trust this website.\n` +
          `  └────────────────────────────────────────────────────\n`,
      );
      if (config.get('notifications') !== false) {
        notify('ScanBridge pairing code', `${ctx.origin} wants to use your scanner. Code: ${code.slice(0, 3)} ${code.slice(3)}`);
      }
      logger.info('pairing.requested', { origin: ctx.origin });
      return { pairingId, expiresIn };
    },
    { public: true },
  );

  route(
    'POST',
    '/v1/pair/confirm',
    async (ctx) => {
      if (!ctx.origin) throw agentError('Origin required.', 'ORIGIN_REQUIRED', 400);
      const body = await readJson(ctx.req, 4096);
      const { token } = auth.confirmPairing(ctx.origin, body.pairingId, body.code);
      logger.info('pairing.confirmed', { origin: ctx.origin });
      return { token };
    },
    { public: true },
  );

  // ------------------------------------------------------------ authenticated
  route('DELETE', '/v1/pair', (ctx) => ({ revoked: auth.revoke(ctx.client.id) }));
  route('GET', '/v1/capabilities', () => engine.capabilities());
  route('GET', '/v1/devices', async (ctx) => {
    const driver = ctx.url.searchParams.get('driver') || engine.spec.defaultDriver(engine.platform);
    return { devices: await engine.devices(driver) };
  });

  route('POST', '/v1/uploads', async (ctx) => {
    const buffer = await readBody(ctx.req, config.get('limits').maxUploadBytes);
    if (!buffer.length) throw agentError('Empty upload.', 'EMPTY_FILE', 400);
    const name = headerText(ctx.req, 'x-filename');
    const u = await engine.addUpload(ctx.client, buffer, name);
    return [201, { id: u.id, name: u.name, size: u.size, type: u.ext }];
  });

  route('POST', '/v1/jobs', async (ctx) => {
    const body = await readJson(ctx.req, config.get('limits').maxJsonBytes);
    return [202, { job: engine.publicJob(engine.createRunJob(ctx.client, body)) }];
  });
  route('GET', '/v1/jobs/:id', (ctx) => ({ job: engine.publicJob(engine.getJob(ctx.client, ctx.params.id), ctx.url.searchParams.get('since')) }));
  route('DELETE', '/v1/jobs/:id', (ctx) => engine.cancel(ctx.client, ctx.params.id));
  route('GET', '/v1/jobs/:id/events', (ctx) => streamEvents(ctx, engine.getJob(ctx.client, ctx.params.id)));
  route('GET', '/v1/jobs/:id/files/:index', (ctx) => {
    const job = engine.getJob(ctx.client, ctx.params.id);
    const file = job.files[Number(ctx.params.index)];
    if (!file) throw agentError('File not found.', 'NOT_FOUND', 404);
    return sendFile(ctx.res, file.file, file.mimeType, file.name);
  });

  route('POST', '/v1/components', async (ctx) => {
    const body = await readJson(ctx.req, 4096);
    return [202, { job: engine.publicJob(engine.createInstallJob(ctx.client, String(body.component || ''))) }];
  });

  route('POST', '/v1/sessions', (ctx) => [201, { session: engine.publicSession(engine.createSession(ctx.client)) }]);
  route('GET', '/v1/sessions/:id', (ctx) => ({ session: engine.publicSession(engine.getSession(ctx.client, ctx.params.id)) }));
  route('DELETE', '/v1/sessions/:id', (ctx) => {
    engine.deleteSession(ctx.client, ctx.params.id);
    return { deleted: true };
  });
  route('POST', '/v1/sessions/:id/scan', async (ctx) => {
    const body = await readJson(ctx.req, config.get('limits').maxJsonBytes);
    return [202, { job: engine.publicJob(engine.sessionScan(ctx.client, ctx.params.id, body.options)) }];
  });
  route('POST', '/v1/sessions/:id/import', async (ctx) => {
    engine.getSession(ctx.client, ctx.params.id);
    const buffer = await readBody(ctx.req, config.get('limits').maxUploadBytes);
    if (!buffer.length) throw agentError('Empty upload.', 'EMPTY_FILE', 400);
    const upload = await engine.addUpload(ctx.client, buffer, headerText(ctx.req, 'x-filename'));
    const job = engine.sessionImport(ctx.client, ctx.params.id, upload, {
      password: headerText(ctx.req, 'x-import-password') || undefined,
      slice: ctx.req.headers['x-import-slice'] || undefined,
    });
    return [202, { job: engine.publicJob(job) }];
  });
  route('PUT', '/v1/sessions/:id/pages', async (ctx) => {
    const body = await readJson(ctx.req, config.get('limits').maxJsonBytes);
    return { session: engine.publicSession(engine.updatePages(ctx.client, ctx.params.id, body.pages)) };
  });
  // Replace a page with an image edited in the browser (crop, straighten, brightness, …).
  route('PUT', '/v1/sessions/:id/pages/:page/image', async (ctx) => {
    engine.getPage(ctx.client, ctx.params.id, ctx.params.page);
    const buffer = await readBody(ctx.req, config.get('limits').maxUploadBytes);
    if (!buffer.length) throw agentError('Empty upload.', 'EMPTY_FILE', 400);
    return { session: engine.publicSession(await engine.replacePageImage(ctx.client, ctx.params.id, ctx.params.page, buffer)) };
  });
  // Undo all edits of a page.
  route('DELETE', '/v1/sessions/:id/pages/:page/image', async (ctx) => ({
    session: engine.publicSession(await engine.revertPage(ctx.client, ctx.params.id, ctx.params.page)),
  }));
  route('GET', '/v1/sessions/:id/pages/:page', (ctx) => {
    const page = engine.getPage(ctx.client, ctx.params.id, ctx.params.page);
    return sendFile(ctx.res, page.file, page.mimeType, null);
  });
  route('POST', '/v1/sessions/:id/export', async (ctx) => {
    const body = await readJson(ctx.req, config.get('limits').maxJsonBytes);
    return [202, { job: engine.publicJob(engine.sessionExport(ctx.client, ctx.params.id, body.options)) }];
  });

  function streamEvents(ctx, job) {
    const { res } = ctx;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
    });
    const since = Number(ctx.url.searchParams.get('since') || 0);
    const write = (e) => res.write(`id: ${e.seq}\nevent: progress\ndata: ${JSON.stringify(e)}\n\n`);
    const end = () => {
      res.write(`event: end\ndata: ${JSON.stringify(engine.publicJob(job, job.events.length))}\n\n`);
      res.end();
    };
    job.events.slice(since).forEach(write);
    if (job.finishedAt) return end();
    const listener = (e) => {
      write(e);
      if (/^job\.(completed|failed|cancelled)$/.test(e.type)) {
        job.listeners.delete(listener);
        end();
      }
    };
    job.listeners.add(listener);
    const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
    ctx.req.on('close', () => {
      clearInterval(ping);
      job.listeners.delete(listener);
    });
    return undefined;
  }

  function sendFile(res, file, mimeType, downloadName) {
    const stat = fs.statSync(file);
    const headers = { 'Content-Type': mimeType, 'Content-Length': stat.size };
    if (downloadName) headers['Content-Disposition'] = `attachment; filename="${downloadName.replace(/["\\\r\n]/g, '_')}"`;
    res.writeHead(200, headers);
    fs.createReadStream(file).pipe(res);
    return undefined;
  }

  // ------------------------------------------------------------ dispatcher
  const server = http.createServer(async (req, res) => {
    const started = Date.now();
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    res.setHeader('Referrer-Policy', 'no-referrer');

    // DNS-rebinding protection: only loopback Host headers are accepted.
    if (!allowedHosts().has(String(req.headers.host || '').toLowerCase())) {
      return send(res, 421, { error: { code: 'INVALID_HOST', message: 'Invalid Host header.' } });
    }

    const origin = req.headers.origin;
    const url = new URL(req.url, `http://127.0.0.1:${port()}`);

    if (origin !== undefined) {
      res.setHeader('Vary', 'Origin');
      if (auth.isOriginAllowedToPair(origin) || auth.tokens.some((t) => t.origin === origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
      }
    }

    if (req.method === 'OPTIONS') {
      if (origin === undefined || !res.getHeader('Access-Control-Allow-Origin')) {
        res.writeHead(403);
        return res.end();
      }
      res.writeHead(204, {
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': ALLOWED_HEADERS,
        'Access-Control-Allow-Private-Network': 'true',
        'Access-Control-Max-Age': '600',
      });
      return res.end();
    }

    const match = routes.find((r) => r.method === req.method && r.regex.test(url.pathname));
    const pathMatches = routes.some((r) => r.regex.test(url.pathname));
    if (!match) {
      return send(res, pathMatches ? 405 : 404, { error: { code: pathMatches ? 'METHOD_NOT_ALLOWED' : 'NOT_FOUND', message: 'Not found.' } });
    }

    const client = auth.authenticate(req.headers.authorization, origin);
    if (!match.isPublic && !client) {
      return send(res, 401, { error: { code: 'UNAUTHORIZED', message: 'Pair this website with the scanner agent first.' } });
    }

    const params = {};
    const m = match.regex.exec(url.pathname);
    match.keys.forEach((k, i) => (params[k] = m[i + 1]));

    try {
      const result = await match.handler({ req, res, url, params, origin, client });
      if (result !== undefined && !res.headersSent) {
        const [status, body] = Array.isArray(result) ? result : [200, result];
        send(res, status, body);
      }
    } catch (err) {
      if (!res.headersSent) sendError(res, err);
      else res.destroy();
      if (!err.status || err.status >= 500) logger.error('request.failed', { path: url.pathname, error: err.stack || String(err) });
    } finally {
      logger.debug('request', { method: req.method, path: url.pathname.replace(/[A-Za-z0-9_-]{16,}/g, ':id'), status: res.statusCode, ms: Date.now() - started, origin });
    }
    return undefined;
  });
  server.requestTimeout = 0; // long scans + SSE; individual NAPS2 runs have their own timeouts
  server.headersTimeout = 30_000;
  return server;
}

module.exports = { createServer, API_VERSION };
