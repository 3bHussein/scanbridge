'use strict';
/**
 * Builds a standalone executable of the agent with Node's Single Executable
 * Applications feature: no Node.js install needed on the user's computer.
 *
 *   node scripts/build-sea.js            -> dist/scanbridge-agent(.exe)
 *
 * Steps: bundle bin/ + src/ (+ the option spec) into one CommonJS file with a tiny
 * module loader, generate the SEA blob, copy the node binary and inject the blob
 * with postject (`npx postject`). On macOS the binary is ad-hoc signed.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const dist = path.join(root, 'dist');
fs.mkdirSync(dist, { recursive: true });

// ---- 1. bundle
const modules = {};
const add = (rel) => {
  const code = fs.readFileSync(path.join(root, rel), 'utf8').replace(/^#!.*\n/, '');
  modules[rel] = rel.endsWith('.json') ? `module.exports = ${code};` : code;
};
add('bin/scanbridge-agent.js');
add('package.json');
for (const f of fs.readdirSync(path.join(root, 'src'))) if (f.endsWith('.js')) add(`src/${f}`);
const spec = fs.readFileSync(path.join(root, '..', 'spec', 'naps2-options.json'), 'utf8');

const bundle = `'use strict';
globalThis.__SCANBRIDGE_SPEC__ = ${spec};
const __path = require('node:path');
const __defs = {
${Object.entries(modules)
  .map(([k, code]) => `${JSON.stringify(k)}: function (module, exports, require, __filename, __dirname) {\n${code}\n}`)
  .join(',\n')}
};
const __cache = {};
function __load(id) {
  if (__cache[id]) return __cache[id].exports;
  const module = { exports: {} };
  __cache[id] = module;
  const dir = __path.posix.dirname(id);
  const localRequire = (req) => {
    if (req.startsWith('.')) {
      let target = __path.posix.normalize(__path.posix.join(dir, req));
      if (!__defs[target] && __defs[target + '.js']) target += '.js';
      if (!__defs[target]) throw new Error('Bundled module not found: ' + req);
      return __load(target);
    }
    return require(req);
  };
  __defs[id](module, module.exports, localRequire, id, dir);
  return module.exports;
}
__load('bin/scanbridge-agent.js');
`;
const bundleFile = path.join(dist, 'scanbridge-agent.bundle.js');
fs.writeFileSync(bundleFile, bundle);
console.log('Bundled', Object.keys(modules).length, 'modules');
if (process.argv.includes('--bundle-only')) process.exit(0);

// ---- 2. SEA blob
const blob = path.join(dist, 'sea-prep.blob');
const seaConfig = path.join(dist, 'sea-config.json');
fs.writeFileSync(seaConfig, JSON.stringify({ main: bundleFile, output: blob, disableExperimentalSEAWarning: true }));
execFileSync(process.execPath, ['--experimental-sea-config', seaConfig], { stdio: 'inherit' });

// ---- 3. executable
const exe = path.join(dist, process.platform === 'win32' ? 'scanbridge-agent.exe' : 'scanbridge-agent');
fs.copyFileSync(process.execPath, exe);
if (process.platform === 'darwin') execFileSync('codesign', ['--remove-signature', exe], { stdio: 'inherit' });
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const args = ['--yes', 'postject@1.0.0-alpha.6', exe, 'NODE_SEA_BLOB', blob, '--sentinel-fuse', 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2'];
if (process.platform === 'darwin') args.push('--macho-segment-name', 'NODE_SEA');
execFileSync(npx, args, { stdio: 'inherit', shell: process.platform === 'win32' });
if (process.platform === 'darwin') execFileSync('codesign', ['--sign', '-', exe], { stdio: 'inherit' });
fs.chmodSync(exe, 0o755);
console.log('Built', exe);
