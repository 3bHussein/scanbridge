#!/usr/bin/env node
'use strict';
/**
 * Fake NAPS2.Console used by the PHP and agent test suites. It mimics the real
 * CLI's argument format, progress output, exit codes and output-file naming
 * (name.1.ext, name.2.ext for multi-file output) without a scanner.
 *
 * Env: FAKE_NAPS2_LOG=<file>   append the received argv as JSON lines
 *      FAKE_NAPS2_DELAY=<ms>   delay per page (cancellation/timeout tests)
 */
const fs = require('node:fs');
const path = require('node:path');

const argv = process.argv.slice(2);
if (process.env.FAKE_NAPS2_LOG) fs.appendFileSync(process.env.FAKE_NAPS2_LOG, JSON.stringify(argv) + '\n');

const opt = (name) => {
  const hit = argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (hit === undefined) return undefined;
  return hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : true;
};
const out = (s) => process.stdout.write(s + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MAGIC = {
  pdf: Buffer.from('%PDF-1.4\n% fake\n'),
  // SOI + JFIF APP0 at 300 dpi, like NAPS2 writes (followed by EOI; there is no image data).
  jpg: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 1, 0x01, 0x2c, 0x01, 0x2c, 0, 0, 0xff, 0xd9]),
  png: Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
  tiff: Buffer.from('II*\x00', 'latin1'),
  bmp: Buffer.from('BM\x00\x00'),
};

async function main() {
  if (opt('version')) return out('NAPS2.Console 8.6.1+fake\nCopyright 2009-2026 NAPS2 Contributors');
  for (const a of argv) {
    if (/^--dpi=/.test(a) && !/^--dpi=\d+$/.test(a)) {
      out("NAPS2.Console 8.6.1\n\nERROR(S):\n  Option 'dpi' is defined with a bad format.\n");
      return 0;
    }
  }
  const driver = opt('driver');
  if (driver === 'sane' || driver === 'apple') {
    out(`The "${driver[0].toUpperCase()}${driver.slice(1)}" driver is not supported on this platform.`);
    return 0;
  }
  if (opt('listdevices')) {
    if (driver !== 'escl') out('Fake Scanner A\nFake Scanner B');
    return 0;
  }
  if (opt('install')) {
    out(`Installed ${opt('install')}.`);
    return 0;
  }
  const lang = opt('ocrlang');
  if (lang && lang !== 'eng') {
    out(`The OCR language "${lang}" is not installed. Run "NAPS2.Console --install ocr-${lang}" to install it.`);
    return 1;
  }

  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const output = typeof opt('output') === 'string'
    ? opt('output')
        .replaceAll('$(YYYY)', String(now.getFullYear()))
        .replaceAll('$(MM)', pad(now.getMonth() + 1))
        .replaceAll('$(DD)', pad(now.getDate()))
    : opt('output');
  if (!output) {
    out('No output specified.');
    return 1;
  }
  const delay = Number(process.env.FAKE_NAPS2_DELAY || 0);
  let pages = 0;
  const imports = typeof opt('import') === 'string' ? opt('import').split(';') : [];
  if (imports.length) out('Importing...');
  for (const [i, entry] of imports.entries()) {
    const file = entry.replace(/\[[^\]]*\]$/, '');
    if (!fs.existsSync(file)) {
      out(`Error importing file. Path: ${file}`);
      out('No scanned pages to export.');
      return 1;
    }
    const isPdf = /\.pdf$/i.test(file);
    const slice = /\[(-?\d*)(:?)(-?\d*)\]$/.exec(entry);
    pages += isPdf && !slice ? 2 : 1; // fake PDFs have two pages
    out(`Imported file ${i + 1} of ${imports.length}.`);
  }

  const number = opt('number') === undefined ? 1 : Number(opt('number'));
  if (number > 0) {
    out('Beginning scan...');
    if (opt('device') === 'missing') {
      out('The selected scanner could not be found.');
      return 1;
    }
    if (opt('source') === 'feeder') {
      out('Starting scan 1 of 1...');
      out('The selected scanner does not support using a feeder. If your scanner does have a feeder, try using a different driver.');
      out('0 page(s) scanned.');
      out('No scanned pages to export.');
      return 1;
    }
    for (let s = 1; s <= number; s++) {
      out(`Starting scan ${s} of ${number}...`);
      const perScan = opt('source') === 'duplex' ? 2 : 1;
      for (let p = 0; p < perScan; p++) {
        await sleep(delay);
        pages += 1;
        out(`Scanned page ${pages}.`);
      }
    }
    out(`${pages} page(s) scanned.`);
  }
  if (!pages) {
    out('No scanned pages to export.');
    return 1;
  }

  const ext = path.extname(output).slice(1).toLowerCase().replace('jpeg', 'jpg').replace('tif', 'tiff').replace('tifff', 'tiff');
  if (!MAGIC[ext]) {
    out('An error occurred when trying to save the file.');
    return 1;
  }
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const multiFile = ext === 'pdf' || ext === 'tiff' ? (opt('split') ? pages : opt('splitsize') ? Math.ceil(pages / Number(opt('splitsize'))) : 1) : pages;
  out('Exporting...');
  const base = output.slice(0, -(ext.length + 1));
  for (let f = 1; f <= multiFile; f++) {
    const file = multiFile > 1 ? `${base}.${f}.${path.extname(output).slice(1)}` : output;
    if (fs.existsSync(file) && !opt('force')) {
      out(`File already exists. Use --force to overwrite. Path: ${file}`);
      return 1;
    }
    out(`Exporting page ${f} of ${multiFile}.`);
    fs.writeFileSync(file, Buffer.concat([MAGIC[ext], Buffer.from(`\nfake page ${f} of ${pages}\n${JSON.stringify(argv.filter((a) => !a.startsWith('--import')))}\n`)]));
  }
  out(`${ext === 'pdf' ? 'Successfully saved PDF file to' : 'Finished saving images to'} ${output}`);
  return 0;
}

main().then(
  (code) => process.exit(code || 0),
  (e) => {
    out(String(e));
    process.exit(1);
  },
);
