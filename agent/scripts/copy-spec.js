'use strict';
// Copies the shared option spec into the npm package (run automatically by `npm pack`).
const fs = require('node:fs');
const path = require('node:path');

fs.copyFileSync(path.join(__dirname, '..', '..', 'spec', 'naps2-options.json'), path.join(__dirname, '..', 'naps2-options.json'));
console.log('Copied naps2-options.json');
