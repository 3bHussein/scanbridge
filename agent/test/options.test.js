'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadSpec } = require('../src/spec');
const opts = require('../src/options');
const output = require('../src/output');

const spec = loadSpec();
const fixtures = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'spec', 'fixtures', `${name}.json`), 'utf8'));
const argv = fixtures('argv-cases');
const out = fixtures('output-cases');

test('argv cases (shared with PHP)', async (t) => {
  for (const c of argv.cases) {
    await t.test(c.name, () => {
      const n = opts.normalize(spec, c.input);
      opts.validate(spec, n.options);
      assert.deepEqual(opts.build(spec, n.options), c.argv);
      assert.equal(n.format, c.format ?? null);
    });
  }
});

test('invalid options (shared with PHP)', async (t) => {
  for (const c of argv.invalid) {
    await t.test(c.name, () => {
      assert.throws(
        () => opts.validate(spec, opts.normalize(spec, c.input).options),
        (e) => e instanceof opts.ValidationError && c.errors.every((k) => k in e.errors),
      );
    });
  }
});

test('normalisation errors (shared with PHP)', async (t) => {
  for (const c of argv.normalizeErrors) {
    await t.test(c.name, () => {
      assert.throws(() => opts.normalize(spec, c.input), (e) => c.errors.every((k) => k in e.errors));
    });
  }
});

test('agent policy', async (t) => {
  for (const c of argv.policy) {
    await t.test(c.name, () => {
      if (!c.errors.length) return assert.doesNotThrow(() => opts.checkPolicy(spec, c.options, c.features || {}));
      assert.throws(
        () => opts.checkPolicy(spec, c.options, c.features || {}),
        (e) => e.code === 'POLICY_VIOLATION' && e.status === 403 && c.errors.every((k) => k in e.errors),
      );
    });
  }
});

test('error output classification (shared with PHP)', async (t) => {
  for (const c of out.errors) {
    await t.test(c.name, () => {
      const e = output.error(spec, c.output, c.exitCode);
      assert.equal(e?.code, c.code);
      if (c.contains) assert.ok(e.message.includes(c.contains));
      if (c.notContains) assert.ok(!e.message.includes(c.notContains), e.message);
    });
  }
  for (const c of out.success) {
    await t.test(c.name, () => assert.equal(output.error(spec, c.output, c.exitCode), null));
  }
});

test('progress parsing (shared with PHP)', async (t) => {
  for (const c of out.progress) {
    await t.test(c.line, () => {
      const p = output.progress(spec, c.line);
      if (c.type === null) return assert.equal(p, null);
      assert.equal(p.type, c.type);
      assert.equal(p.current, c.current);
      assert.equal(p.total, c.total);
      if (c.notContains) assert.ok(!p.message.includes(c.notContains));
    });
  }
});

test('device list parsing', () => {
  assert.deepEqual(output.deviceNames(out.devices.output), out.devices.names);
});

test('encryption XML', () => {
  const enc = opts.normalize(spec, { encryption: { userPassword: 'a<b&"', allowPrinting: false } }).encryption;
  const xml = opts.encryptionXml(enc);
  assert.match(xml, /<UserPassword>a&lt;b&amp;&quot;<\/UserPassword>/);
  assert.match(xml, /<AllowPrinting>false<\/AllowPrinting>/);
  assert.match(xml, /<AllowAnnotations>true<\/AllowAnnotations>/);
  assert.doesNotMatch(xml, /OwnerPassword/);
});

test('output base name is restricted', async (t) => {
  assert.equal(opts.baseName(null), 'scan');
  const names = fixtures('filename-cases');
  for (const c of names.valid) {
    await t.test(`accepts ${JSON.stringify(c.input)}`, () => assert.equal(opts.baseName(c.input), c.base));
  }
  for (const c of names.invalid) {
    await t.test(`rejects ${JSON.stringify(c.input)}`, () =>
      assert.throws(
        () => opts.baseName(c.input),
        (e) => e.code === 'INVALID_OPTIONS' && e.errors.filename.includes(c.error),
      ),
    );
  }
});
