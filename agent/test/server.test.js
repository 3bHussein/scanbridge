'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { startAgent } = require('./helpers');

const ORIGIN = 'https://app.example.com';
const PDF = Buffer.from('%PDF-1.4\nfake');
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

test('agent HTTP API', async (t) => {
  const agent = await startAgent();
  t.after(() => agent.stop());
  const { request } = agent;

  await t.test('status is public and leaks nothing sensitive', async () => {
    const r = await request('GET', '/v1/status');
    assert.equal(r.status, 200);
    assert.equal(r.data.paired, false);
    assert.equal(r.data.naps2.version, '8.6.1');
    assert.deepEqual(Object.keys(r.data).sort(), ['apiVersion', 'name', 'naps2', 'paired', 'platform', 'version']);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  });

  await t.test('rejects foreign Host headers (DNS rebinding)', async () => {
    // fetch() cannot override Host, so use http.request.
    const status = await new Promise((resolve, reject) => {
      const url = new URL(agent.base);
      require('node:http')
        .get({ host: url.hostname, port: url.port, path: '/v1/status', headers: { Host: 'attacker.example' } }, (res) => {
          res.resume();
          resolve(res.statusCode);
        })
        .on('error', reject);
    });
    assert.equal(status, 421);
  });

  await t.test('requires authentication', async () => {
    assert.equal((await request('GET', '/v1/devices')).status, 401);
    assert.equal((await request('GET', '/v1/devices', { token: 'sbt_' + 'x'.repeat(43) })).status, 401);
  });

  await t.test('pairing binds the token to the origin', async () => {
    const token = await agent.pair(ORIGIN);
    assert.match(token, /^sbt_/);
    const ok = await request('GET', '/v1/devices?driver=wia', { token, origin: ORIGIN });
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('access-control-allow-origin'), ORIGIN);
    assert.deepEqual(ok.data.devices.map((d) => d.name), ['Fake Scanner A', 'Fake Scanner B']);
    assert.equal((await request('GET', '/v1/devices', { token, origin: 'https://evil.example' })).status, 401);
    assert.equal((await request('GET', '/v1/devices', { token })).status, 401, 'browser token without Origin');
    assert.ok(!agent.config.data.tokens.some((x) => x.hash === token), 'tokens are stored hashed');
  });

  await t.test('server tokens cannot be used from a web page', async () => {
    const token = agent.serverToken();
    assert.equal((await request('GET', '/v1/devices', { token })).status, 200);
    assert.equal((await request('GET', '/v1/devices', { token, origin: ORIGIN })).status, 401);
  });

  await t.test('wrong pairing codes are limited', async () => {
    const req = await request('POST', '/v1/pair/request', { origin: ORIGIN, json: {} });
    for (let i = 0; i < 5; i++) {
      const r = await request('POST', '/v1/pair/confirm', { origin: ORIGIN, json: { pairingId: req.data.pairingId, code: '000000' } });
      assert.ok([403, 410].includes(r.status));
    }
    const code = /Code:\s+(\d{3}) (\d{3})/.exec(agent.notices.at(-1));
    const late = await request('POST', '/v1/pair/confirm', { origin: ORIGIN, json: { pairingId: req.data.pairingId, code: code[1] + code[2] } });
    assert.equal(late.status, 410, 'request is void after too many attempts');
  });

  await t.test('pairing cannot be confirmed from another origin', async () => {
    const req = await request('POST', '/v1/pair/request', { origin: ORIGIN, json: {} });
    const code = /Code:\s+(\d{3}) (\d{3})/.exec(agent.notices.at(-1));
    const r = await request('POST', '/v1/pair/confirm', { origin: 'https://evil.example', json: { pairingId: req.data.pairingId, code: code[1] + code[2] } });
    assert.equal(r.status, 403);
  });

  await t.test('many origins cannot flood the user with pairing prompts', async () => {
    agent.auth.pending.clear();
    const statuses = [];
    for (let i = 0; i < 8; i++) {
      statuses.push((await request('POST', '/v1/pair/request', { origin: `https://s${i}.flood.example`, json: {} })).status);
    }
    assert.deepEqual(statuses, [200, 200, 200, 200, 200, 429, 429, 429]);
    agent.auth.pending.clear();
  });

  await t.test('preflight allows private network access', async () => {
    const res = await fetch(agent.base + '/v1/devices', {
      method: 'OPTIONS',
      headers: { Origin: ORIGIN, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Private-Network': 'true' },
    });
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('access-control-allow-private-network'), 'true');
    assert.match(res.headers.get('access-control-allow-headers'), /Authorization/);
  });

  await t.test('scan job with progress and download', async () => {
    const token = agent.serverToken();
    const r = await request('POST', '/v1/jobs', { token, json: { options: { driver: 'wia', source: 'duplex', format: 'pdf', filename: 'Report $(YYYY)' } } });
    assert.equal(r.status, 202);
    const job = await agent.waitJob(token, r.data.job);
    assert.equal(job.status, 'completed');
    assert.match(job.files[0].name, /^Report \d{4}\.pdf$/);
    assert.ok(job.events.some((e) => e.type === 'scan.page'));
    const file = await request('GET', `/v1/jobs/${job.id}/files/0`, { token });
    assert.equal(file.headers.get('content-type'), 'application/pdf');
    assert.ok(file.raw.toString('latin1').startsWith('%PDF'));
    assert.ok(!JSON.stringify(job).includes(agent.engine.root), 'no local paths leak');
  });

  await t.test('jobs are private to their client', async () => {
    const a = agent.serverToken();
    const b = agent.serverToken();
    const r = await request('POST', '/v1/jobs', { token: a, json: { options: { driver: 'wia' } } });
    assert.equal((await request('GET', `/v1/jobs/${r.data.job.id}`, { token: b })).status, 404);
    assert.equal((await request('DELETE', `/v1/jobs/${r.data.job.id}`, { token: b })).status, 404);
  });

  await t.test('rejects internal and interactive options', async () => {
    const token = agent.serverToken();
    for (const options of [{ output: 'C:/Windows/x.pdf' }, { import: '/etc/passwd' }, { waitScan: true }, { email: 'a.pdf' }, { profile: 'x' }]) {
      const r = await request('POST', '/v1/jobs', { token, json: { options } });
      assert.equal(r.status, 403, JSON.stringify(options));
      assert.equal(r.data.error.code, 'POLICY_VIOLATION');
    }
    const bad = await request('POST', '/v1/jobs', { token, json: { options: { dpi: 'abc' } } });
    assert.equal(bad.status, 400);
    assert.ok(bad.data.error.errors.dpi);
  });

  await t.test('NAPS2 errors become job failures with codes', async () => {
    const token = agent.serverToken();
    const r = await request('POST', '/v1/jobs', { token, json: { options: { driver: 'wia', device: 'missing' } } });
    const job = await agent.waitJob(token, r.data.job);
    assert.equal(job.status, 'failed');
    assert.equal(job.error.code, 'DEVICE_NOT_FOUND');
  });

  await t.test('uploads are type-checked by content and size-limited', async () => {
    const token = agent.serverToken();
    const bad = await request('POST', '/v1/uploads', { token, body: Buffer.from('MZ evil.exe'), headers: { 'X-Filename': 'scan.pdf' } });
    assert.equal(bad.status, 415);
    const ok = await request('POST', '/v1/uploads', { token, body: PDF, headers: { 'X-Filename': 'a.pdf' } });
    assert.equal(ok.status, 201);
    agent.config.data.limits.maxUploadBytes = 10;
    const big = await request('POST', '/v1/uploads', { token, body: Buffer.alloc(100, 0x25) });
    assert.equal(big.status, 413);
    agent.config.data.limits.maxUploadBytes = 100 * 1024 * 1024;
    // Malformed percent-encoding in a header is the client's mistake: 400, not 500.
    const badName = await request('POST', '/v1/uploads', { token, body: PDF, headers: { 'X-Filename': '%E0%A4%A' } });
    assert.equal(badName.status, 400);
    assert.equal(badName.data.error.code, 'INVALID_HEADER');
    const session = (await request('POST', '/v1/sessions', { token, json: {} })).data.session;
    const badPassword = await request('POST', `/v1/sessions/${session.id}/import`, { token, body: PDF, headers: { 'X-Import-Password': '%zz' } });
    assert.equal(badPassword.status, 400);
    assert.equal(badPassword.data.error.code, 'INVALID_HEADER');
    await request('DELETE', `/v1/sessions/${session.id}`, { token });
  });

  await t.test('imports with slices produce documents', async () => {
    const token = agent.serverToken();
    const up = await request('POST', '/v1/uploads', { token, body: PDF });
    const r = await request('POST', '/v1/jobs', { token, json: { options: { format: 'pdf', split: true }, imports: [{ upload: up.data.id }] } });
    const job = await agent.waitJob(token, r.data.job);
    assert.equal(job.files.length, 2);
    const sliced = await request('POST', '/v1/jobs', { token, json: { options: {}, imports: [{ upload: up.data.id, slice: '[0]; rm -rf /' }] } });
    assert.equal(sliced.status, 400);
    const other = agent.serverToken();
    const stolen = await request('POST', '/v1/jobs', { token: other, json: { options: {}, imports: [{ upload: up.data.id }] } });
    assert.equal(stolen.status, 404);
  });

  await t.test('editable sessions: scan, import, reorder, rotate, delete, export', async () => {
    const token = agent.serverToken();
    const s = (await request('POST', '/v1/sessions', { token, json: {} })).data.session;
    let job = (await request('POST', `/v1/sessions/${s.id}/scan`, { token, json: { options: { driver: 'wia', source: 'duplex', bitDepth: 'gray' } } })).data.job;
    job = await agent.waitJob(token, job);
    assert.equal(job.status, 'completed', JSON.stringify(job.error));
    assert.equal(job.result.pages.length, 2);

    job = (await request('POST', `/v1/sessions/${s.id}/import`, { token, body: JPG, headers: { 'X-Filename': 'photo.jpg' } })).data.job;
    job = await agent.waitJob(token, job);
    assert.equal(job.result.pages.length, 1);

    job = (await request('POST', `/v1/sessions/${s.id}/import`, { token, body: PDF, headers: { 'X-Filename': 'doc.pdf', 'X-Import-Slice': '[0]' } })).data.job;
    job = await agent.waitJob(token, job);
    assert.equal(job.status, 'completed');

    let session = (await request('GET', `/v1/sessions/${s.id}`, { token })).data.session;
    assert.equal(session.pages.length, 4);
    const img = await request('GET', `/v1/sessions/${s.id}/pages/${session.pages[2].id}`, { token });
    assert.equal(img.headers.get('content-type'), 'image/jpeg');

    const [p1, p2, p3] = session.pages;
    const upd = await request('PUT', `/v1/sessions/${s.id}/pages`, { token, json: { pages: [{ id: p3.id, rotation: 90 }, { id: p1.id }, { id: p2.id, rotation: -90 }] } });
    assert.deepEqual(upd.data.session.pages.map((p) => [p.id, p.rotation]), [[p3.id, 90], [p1.id, 0], [p2.id, 270]]);
    assert.equal((await request('PUT', `/v1/sessions/${s.id}/pages`, { token, json: { pages: [{ id: p1.id, rotation: 45 }] } })).status, 400);
    assert.equal((await request('PUT', `/v1/sessions/${s.id}/pages`, { token, json: { pages: [{ id: p1.id }, { id: p1.id }] } })).status, 400);

    job = (await request('POST', `/v1/sessions/${s.id}/export`, { token, json: { options: { format: 'pdf', ocr: 'eng', pdf: { title: 'Out' } } } })).data.job;
    job = await agent.waitJob(token, job);
    assert.equal(job.status, 'completed', JSON.stringify(job.error));
    assert.ok(job.events.some((e) => e.type === 'export.rotate'));
    assert.equal(job.files[0].mimeType, 'application/pdf');

    assert.equal((await request('GET', `/v1/sessions/${s.id}`, { token: agent.serverToken() })).status, 404);
    assert.equal((await request('DELETE', `/v1/sessions/${s.id}`, { token })).status, 200);
    assert.equal((await request('GET', `/v1/sessions/${s.id}`, { token })).status, 404);
  });

  await t.test('edited pages: replace image keeps DPI, resets rotation, can be undone', async () => {
    const { readDpi } = require('../src/imagemeta');
    const token = agent.serverToken();
    const s = (await request('POST', '/v1/sessions', { token, json: {} })).data.session;
    let job = (await request('POST', `/v1/sessions/${s.id}/scan`, { token, json: { options: { driver: 'wia' } } })).data.job;
    assert.equal((await agent.waitJob(token, job)).status, 'completed');
    let page = (await request('GET', `/v1/sessions/${s.id}`, { token })).data.session.pages[0];
    assert.equal(page.edited, false);
    const original = (await request('GET', `/v1/sessions/${s.id}/pages/${page.id}`, { token })).raw;
    assert.deepEqual(readDpi(original), { x: 300, y: 300 });
    await request('PUT', `/v1/sessions/${s.id}/pages`, { token, json: { pages: [{ id: page.id, rotation: 90 }] } });

    // A canvas-encoded JPEG: JFIF without units.
    const edited = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);
    const url = `/v1/sessions/${s.id}/pages/${page.id}/image`;
    let res = await request('PUT', url, { token, body: edited, headers: { 'Content-Type': 'image/jpeg' } });
    assert.equal(res.status, 200, res.raw.toString());
    page = res.data.session.pages[0];
    assert.equal(page.edited, true);
    assert.equal(page.rotation, 0);
    assert.equal(page.version, 1);
    const stored = (await request('GET', `/v1/sessions/${s.id}/pages/${page.id}`, { token })).raw;
    assert.deepEqual(readDpi(stored), { x: 300, y: 300 }, 'DPI copied from the original');

    // Editing again keeps the original for undo.
    res = await request('PUT', url, { token, body: edited });
    assert.equal(res.data.session.pages[0].version, 2);

    // Only JPEG/PNG are accepted; other sessions' pages are not reachable.
    assert.equal((await request('PUT', url, { token, body: Buffer.from('%PDF-1.4 x') })).status, 415);
    assert.equal((await request('PUT', url, { token, body: Buffer.alloc(0) })).status, 400);
    assert.equal((await request('PUT', url, { token: agent.serverToken(), body: edited })).status, 404);
    assert.equal((await request('PUT', `/v1/sessions/${s.id}/pages/nope/image`, { token, body: edited })).status, 404);

    res = await request('DELETE', url, { token });
    page = res.data.session.pages[0];
    assert.equal(page.edited, false);
    assert.equal(page.rotation, 90, 'original rotation restored');
    assert.deepEqual((await request('GET', `/v1/sessions/${s.id}/pages/${page.id}`, { token })).raw, original);
    assert.equal((await request('DELETE', url, { token })).status, 200, 'undo without edits is a no-op');

    job = (await request('POST', `/v1/sessions/${s.id}/export`, { token, json: { options: { format: 'pdf' } } })).data.job;
    assert.equal((await agent.waitJob(token, job)).status, 'completed');
  });

  await t.test('cancellation stops a running scan', async () => {
    process.env.FAKE_NAPS2_DELAY = '2000';
    try {
      const token = agent.serverToken();
      const r = await request('POST', '/v1/jobs', { token, json: { options: { driver: 'wia', number: 10 } } });
      await new Promise((res) => setTimeout(res, 400));
      assert.equal((await request('DELETE', `/v1/jobs/${r.data.job.id}`, { token })).status, 200);
      const job = await agent.waitJob(token, r.data.job);
      assert.equal(job.status, 'cancelled');
    } finally {
      delete process.env.FAKE_NAPS2_DELAY;
    }
  });

  await t.test('progress is streamed as server-sent events', async () => {
    const token = agent.serverToken();
    const r = await request('POST', '/v1/jobs', { token, json: { options: { driver: 'wia' } } });
    const res = await fetch(`${agent.base}/v1/jobs/${r.data.job.id}/events`, { headers: { Authorization: `Bearer ${token}` } });
    assert.match(res.headers.get('content-type'), /text\/event-stream/);
    const text = await res.text();
    assert.match(text, /event: progress/);
    assert.match(text, /event: end\ndata: .*"status":"completed"/);
  });

  await t.test('rejects oversized and malformed JSON', async () => {
    const token = agent.serverToken();
    assert.equal((await request('POST', '/v1/jobs', { token, body: '{', headers: { 'Content-Type': 'application/json' } })).status, 400);
    assert.equal((await request('POST', '/v1/jobs', { token, body: '{}', headers: { 'Content-Type': 'text/plain' } })).status, 415);
    const huge = JSON.stringify({ options: { pdfTitle: 'x'.repeat(2 * 1024 * 1024) } });
    assert.equal((await request('POST', '/v1/jobs', { token, body: huge, headers: { 'Content-Type': 'application/json' } })).status, 413);
  });
});

test('allowedOrigins restricts who may pair', async (t) => {
  const agent = await startAgent({ allowedOrigins: ['https://*.example.com'] });
  t.after(() => agent.stop());
  assert.equal((await agent.request('POST', '/v1/pair/request', { origin: 'https://app.example.com', json: {} })).status, 200);
  assert.equal((await agent.request('POST', '/v1/pair/request', { origin: 'https://example.com.evil.net', json: {} })).status, 403);
  const pre = await fetch(agent.base + '/v1/status', { method: 'OPTIONS', headers: { Origin: 'https://evil.net', 'Access-Control-Request-Method': 'GET' } });
  assert.equal(pre.status, 403);
});

test('agent without NAPS2 reports it clearly', async (t) => {
  const agent = await startAgent({ command: null });
  t.after(() => agent.stop());
  const s = await agent.request('GET', '/v1/status');
  assert.equal(s.data.naps2.found, false);
  const r = await agent.request('GET', '/v1/devices', { token: agent.serverToken() });
  assert.equal(r.status, 503);
  assert.equal(r.data.error.code, 'NAPS2_NOT_FOUND');
});
