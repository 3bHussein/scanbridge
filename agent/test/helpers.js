'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Config } = require('../src/config');
const { loadSpec } = require('../src/spec');
const { Auth } = require('../src/auth');
const { Engine } = require('../src/engine');
const { createServer } = require('../src/server');

const FAKE = path.join(__dirname, '..', '..', 'tests', 'fixtures', 'fake-naps2.js');

/** Starts an in-process agent backed by the fake NAPS2 on a random port. */
async function startAgent({ command, ...overrides } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-agent-test-'));
  const config = Config.load(path.join(dir, 'agent.json'), { port: 1, tempDir: dir, notifications: false, ...overrides });
  const notices = [];
  const logger = {
    debug() {},
    info() {},
    warn() {},
    error() {},
    notice: (t) => notices.push(t),
  };
  const spec = loadSpec();
  const auth = new Auth(config, logger);
  const engine = new Engine({ spec, config, logger, platform: 'windows', command: command === undefined ? [process.execPath, FAKE] : command });
  await engine.init();
  const server = createServer({ config, auth, engine, logger, version: 'test' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  config.data.port = server.address().port;
  const base = `http://127.0.0.1:${config.data.port}`;

  const request = async (method, url, { token, origin, json, body, headers = {} } = {}) => {
    const h = { ...headers };
    if (token) h.Authorization = `Bearer ${token}`;
    if (origin) h.Origin = origin;
    if (json !== undefined) {
      h['Content-Type'] = 'application/json';
      body = JSON.stringify(json);
    }
    const res = await fetch(base + url, { method, headers: h, body });
    const text = Buffer.from(await res.arrayBuffer());
    let data = null;
    try {
      data = JSON.parse(text.toString('utf8'));
    } catch {
      /* binary */
    }
    return { status: res.status, headers: res.headers, data, raw: text };
  };

  const waitJob = async (token, job, opts = {}) => {
    for (let i = 0; i < 200; i++) {
      const r = await request('GET', `/v1/jobs/${job.id}`, { token, ...opts });
      if (['completed', 'failed', 'cancelled'].includes(r.data.job.status)) return r.data.job;
      await new Promise((res) => setTimeout(res, 25));
    }
    throw new Error('job did not finish');
  };

  const pair = async (origin) => {
    const req = await request('POST', '/v1/pair/request', { origin, json: { clientName: 'test' } });
    const code = /Code:\s+(\d{3}) (\d{3})/.exec(notices[notices.length - 1]);
    const conf = await request('POST', '/v1/pair/confirm', { origin, json: { pairingId: req.data.pairingId, code: code[1] + code[2] } });
    return conf.data.token;
  };

  return {
    base,
    config,
    auth,
    engine,
    notices,
    request,
    waitJob,
    pair,
    serverToken: () => auth.createToken({ name: 'server' }).token,
    async stop() {
      await new Promise((r) => server.close(r));
      await engine.shutdown();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

module.exports = { startAgent, FAKE };
