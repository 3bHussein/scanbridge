// Runs the browser SDK (fetch + streams) in Node against a real in-process agent with the fake NAPS2.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { ScanBridgeClient, ScanBridgeError, trimTrailingSlashes } from '../src/scanbridge.js';

const require = createRequire(import.meta.url);
const { startAgent } = require('../../agent/test/helpers.js');

test('browser SDK', async (t) => {
  const agent = await startAgent();
  t.after(() => agent.stop());
  // In Node there is no Origin header, so use a server token.
  const client = new ScanBridgeClient({ agentUrl: agent.base, token: agent.serverToken() });

  await t.test('status and capabilities', async () => {
    const s = await client.status();
    assert.equal(s.reachable, true);
    assert.equal(s.paired, true);
    const caps = await client.capabilities();
    assert.deepEqual(caps.drivers, ['wia', 'twain', 'escl']);
    assert.ok(caps.options.some((o) => o.key === 'dpi'));
    assert.ok(!caps.options.some((o) => o.key === 'output'), 'internal options are hidden');
  });

  await t.test('unreachable agent is reported, not thrown', async () => {
    const s = await new ScanBridgeClient({ agentUrl: 'http://127.0.0.1:1' }).status({ timeout: 500 });
    assert.equal(s.reachable, false);
  });

  await t.test('devices', async () => {
    assert.deepEqual(await client.devices('wia'), [{ name: 'Fake Scanner A', driver: 'wia' }, { name: 'Fake Scanner B', driver: 'wia' }]);
  });

  await t.test('direct scan streams progress', async () => {
    const events = [];
    const result = await client.scan({ driver: 'wia', format: 'pdf' }, { onProgress: (e) => events.push(e.type) });
    assert.ok(events.includes('scan.page'));
    assert.ok(events.includes('job.completed'));
    const blob = await result.file.blob();
    assert.equal(blob.type, 'application/pdf');
    assert.ok((await blob.text()).startsWith('%PDF'));
  });

  await t.test('run() uploads and converts files', async () => {
    const pdf = new File(['%PDF-1.4 x'], 'in.pdf', { type: 'application/pdf' });
    const result = await client.run({ files: [pdf, { file: pdf, slice: '[0]' }], options: { format: 'png' } });
    assert.equal(result.files.length, 3);
    assert.equal(result.files[0].mimeType, 'image/png');
  });

  await t.test('session workflow', async () => {
    const session = await client.createSession();
    const ids = await session.scan({ driver: 'wia', source: 'duplex' });
    assert.equal(ids.length, 2);
    await session.import(new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1])], 'p.jpg'));
    assert.equal(session.pages.length, 3);

    await session.rotate(session.pages[0].id, 90);
    await session.rotate(session.pages[0].id, 270);
    assert.equal(session.pages[0].rotation, 0);
    await session.rotate(session.pages[1].id, -90);
    assert.equal(session.pages[1].rotation, 270);

    const last = session.pages[2].id;
    await session.move(2, 0);
    assert.equal(session.pages[0].id, last);
    await session.remove(last);
    assert.equal(session.pages.length, 2);

    const result = await session.export({ format: 'pdf', pdf: { compat: 'A2-b' } });
    assert.equal(result.files.length, 1);
    await session.close();
  });

  await t.test('edited pages: replace, cache refresh, undo', async () => {
    const session = await client.createSession();
    await session.scan({ driver: 'wia' });
    const id = session.pages[0].id;
    const before = await session.pageUrl(id);
    assert.equal(await session.pageUrl(id), before, 'cached while unchanged');
    const original = new Uint8Array(await (await session.pageBlob(id)).arrayBuffer());

    const edited = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9])], { type: 'image/jpeg' });
    await session.replacePage(id, edited);
    assert.equal(session.pages[0].edited, true);
    assert.notEqual(await session.pageUrl(id), before, 'a new version gets a new URL');
    const stored = new Uint8Array(await (await session.pageBlob(id)).arrayBuffer());
    assert.deepEqual([...stored.subarray(13, 18)], [1, 0x01, 0x2c, 0x01, 0x2c], 'agent applied the original 300 dpi');

    await assert.rejects(session.replacePage(id, new Blob(['%PDF-1.4'])), (e) => e.code === 'TYPE_NOT_ALLOWED' && e.status === 415);
    await session.revertPage(id);
    assert.equal(session.pages[0].edited, false);
    assert.deepEqual(new Uint8Array(await (await session.pageBlob(id)).arrayBuffer()), original);
    await session.close();
  });

  await t.test('errors carry codes', async () => {
    await assert.rejects(client.scan({ driver: 'wia', device: 'missing' }), (e) => e instanceof ScanBridgeError && e.code === 'DEVICE_NOT_FOUND');
    await assert.rejects(client.scan({ dpi: 1 }), (e) => e.code === 'INVALID_OPTIONS' && 'dpi' in e.errors);
    await assert.rejects(client.scan({ waitScan: true }), (e) => e.code === 'POLICY_VIOLATION' && e.status === 403);
  });

  await t.test('abort cancels the job', async () => {
    process.env.FAKE_NAPS2_DELAY = '2000';
    try {
      const ctrl = new AbortController();
      setTimeout(() => ctrl.abort(), 300);
      await assert.rejects(client.scan({ driver: 'wia', number: 10 }, { signal: ctrl.signal }));
    } finally {
      delete process.env.FAKE_NAPS2_DELAY;
    }
  });

  await t.test('a revoked token unpairs the client', async () => {
    const c = new ScanBridgeClient({ agentUrl: agent.base, token: agent.serverToken() });
    let unpaired = false;
    c.addEventListener('unpaired', () => (unpaired = true));
    await c.unpair();
    assert.equal(c.isPaired(), false);
    assert.equal(unpaired, true);
  });
});

test('agent URL loses trailing slashes in linear time', () => {
  assert.equal(trimTrailingSlashes('http://127.0.0.1:17821///'), 'http://127.0.0.1:17821');
  assert.equal(trimTrailingSlashes('http://127.0.0.1:17821'), 'http://127.0.0.1:17821');
  assert.equal(trimTrailingSlashes('///'), '');
  assert.equal(trimTrailingSlashes(''), '');
  assert.equal(new ScanBridgeClient({ agentUrl: 'http://localhost:9//', storage: new Map() }).agentUrl, 'http://localhost:9');
  // The input that made /\/+$/ slow: a long run of slashes followed by another character.
  const evil = '/'.repeat(200000) + 'x';
  const started = performance.now();
  assert.equal(trimTrailingSlashes(evil), evil);
  assert.ok(performance.now() - started < 100, 'should be linear');
});
