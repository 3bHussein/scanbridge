import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
export default {
  // Only needed inside this repository, where @scanbridge/client is linked from ../../js.
  // An app that installs it from npm can drop this.
  turbopack: { root: resolve(here, '../..') },
};
