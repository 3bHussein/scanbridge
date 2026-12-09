'use strict';

/**
 * Option normalisation, validation, policy and argv building.
 * Mirrors src/Options/*.php in the PHP SDK; both are tested against
 * spec/fixtures/argv-cases.json so they cannot drift apart.
 */

const ALIASES = {
  paperSize: 'pageSize',
  pagesize: 'pageSize',
  resolution: 'dpi',
  color: 'bitDepth',
  colorMode: 'bitDepth',
  mode: 'bitDepth',
  bitdepth: 'bitDepth',
  scans: 'number',
  tiffCompression: 'tiffComp',
  progressWindow: 'progress',
  useSavedEncryption: 'useSavedEncryptConfig',
};

const BIT_DEPTH = {
  color: 'color', colour: 'color', rgb: 'color',
  gray: 'gray', grey: 'gray', grayscale: 'gray', greyscale: 'gray',
  bw: 'bw', blackwhite: 'bw', black_white: 'bw', mono: 'bw', monochrome: 'bw', lineart: 'bw',
};
const SOURCE = { flatbed: 'glass', glass: 'glass', adf: 'feeder', feeder: 'feeder', duplex: 'duplex' };
const ORDER = {
  interleave: 'interleave',
  altinterleave: 'altInterleave',
  deinterleave: 'deinterleave',
  altdeinterleave: 'altDeinterleave',
  reverse: 'reverse',
};
const PDF_KEYS = {
  title: 'pdfTitle',
  author: 'pdfAuthor',
  subject: 'pdfSubject',
  keywords: 'pdfKeywords',
  compat: 'pdfCompat',
  compatibility: 'pdfCompat',
  useSavedMetadata: 'useSavedMetadata',
  useSavedEncryption: 'useSavedEncryptConfig',
};
const EMAIL_KEYS = {
  filename: 'email',
  attachment: 'email',
  to: 'to',
  cc: 'cc',
  bcc: 'bcc',
  subject: 'subject',
  body: 'body',
  autoSend: 'autoSend',
  silentSend: 'silentSend',
};
const PDF_COMPAT = { default: 'default', a1b: 'A1-b', a2b: 'A2-b', a3b: 'A3-b', a3u: 'A3-u' };
const PERMISSIONS = [
  'allowContentCopyingForAccessibility',
  'allowAnnotations',
  'allowDocumentAssembly',
  'allowContentCopying',
  'allowFormFilling',
  'allowFullQualityPrinting',
  'allowDocumentModification',
  'allowPrinting',
];

const PAGE_SIZE_DIMENSION = /^\d{1,4}(\.\d{1,3})?x\d{1,4}(\.\d{1,3})?(in|cm|mm)$/;
const OCR_LANG = /^[a-z]{3}(_[a-z]{2,5})?(\+[a-z]{3}(_[a-z]{2,5})?){0,9}$/;
const EMAIL = /^[^\s@,;<>"]{1,64}@[^\s@,;<>"]{1,253}\.[^\s@,;<>"]{2,63}$/;
const FILENAME = /^(?!\.)[\p{L}\p{N} ._()\-$]{1,200}\.[a-z]{3,4}$/u;

class ValidationError extends Error {
  constructor(errors) {
    super(
      'Invalid scan options: ' +
        Object.entries(errors)
          .map(([k, v]) => `${k}: ${v}`)
          .join('; '),
    );
    this.code = 'INVALID_OPTIONS';
    this.errors = errors;
    this.status = 400;
  }
}

const joinList = (v) => (Array.isArray(v) ? v.join(',') : v);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Friendly options -> { options (canonical), format, filename, encryption }. */
function normalize(spec, input) {
  if (!isPlainObject(input)) throw new ValidationError({ options: 'Must be an object.' });
  const out = {};
  const errors = {};
  let format = null;
  let filename = null;
  let encryption = null;

  for (const [rawKey, value] of Object.entries(input)) {
    const key = ALIASES[rawKey] || rawKey;
    if (value === null || value === undefined) continue;

    switch (key) {
      case 'format':
        format = String(value).toLowerCase();
        if (!spec.outputFormat(format)) {
          errors.format = 'Unsupported format. Allowed: ' + Object.keys(spec.outputFormats).join(', ');
        }
        continue;
      case 'filename':
        filename = String(value);
        continue;
      case 'ocr':
        if (value === true) out.enableOcr = true;
        else if (value === false) out.disableOcr = true;
        else out.ocrLang = Array.isArray(value) ? value.join('+') : String(value);
        continue;
      case 'ocrLang':
        out.ocrLang = Array.isArray(value) ? value.join('+') : String(value);
        continue;
      case 'pdf':
        if (!isPlainObject(value)) {
          errors.pdf = 'Must be an object.';
          continue;
        }
        for (const [pk, pv] of Object.entries(value)) {
          if (!PDF_KEYS[pk]) errors[`pdf.${pk}`] = 'Unknown PDF option.';
          else out[PDF_KEYS[pk]] = pv;
        }
        continue;
      case 'encryption':
        try {
          encryption = normalizeEncryption(value);
        } catch (e) {
          if (e instanceof ValidationError) Object.assign(errors, e.errors);
          else throw e;
        }
        continue;
      case 'order':
        for (const o of [].concat(value)) {
          const flag = ORDER[String(o).toLowerCase()];
          if (!flag) errors.order = 'Allowed: interleave, altInterleave, deinterleave, altDeinterleave, reverse.';
          else out[flag] = true;
        }
        continue;
      case 'split':
        normalizeSplit(value, out, errors);
        continue;
      case 'email':
        if (typeof value === 'string') {
          out.email = value;
          continue;
        }
        if (!isPlainObject(value)) {
          errors.email = 'Must be a filename or an object.';
          continue;
        }
        for (const [ek, ev] of Object.entries(value)) {
          if (!EMAIL_KEYS[ek]) errors[`email.${ek}`] = 'Unknown email option.';
          else out[EMAIL_KEYS[ek]] = joinList(ev);
        }
        continue;
      case 'to':
      case 'cc':
      case 'bcc':
        out[key] = joinList(value);
        continue;
      case 'bitDepth':
        out.bitDepth = BIT_DEPTH[String(value).toLowerCase()] || value;
        continue;
      case 'source':
        out.source = SOURCE[String(value).toLowerCase()] || value;
        continue;
      case 'pageSize':
      case 'driver':
        out[key] = typeof value === 'string' ? value.toLowerCase() : value;
        continue;
      default:
        break;
    }

    if (!spec.has(key)) {
      errors[rawKey] = 'Unknown option.';
      continue;
    }
    out[key] = value;
  }

  if (typeof out.pdfCompat === 'string') {
    let c = out.pdfCompat.toLowerCase().replace(/[-_/ ]/g, '');
    if (c.startsWith('pdf')) c = c.slice(3);
    out.pdfCompat = PDF_COMPAT[c] || out.pdfCompat;
  }

  if (out.profile === undefined && out.noProfile === undefined && !out.autosave) out.noProfile = true;

  for (const [k, v] of Object.entries(out)) {
    if (v === false && spec.option(k)?.type === 'flag') delete out[k];
  }

  if (Object.keys(errors).length) throw new ValidationError(errors);
  return { options: out, format, filename, encryption };
}

function normalizeSplit(value, out, errors) {
  if (value === false) return;
  if (value === true) {
    out.split = true;
    return;
  }
  if (Number.isInteger(value) || (typeof value === 'string' && /^\d+$/.test(value))) {
    out.splitSize = Number(value);
    return;
  }
  const mode = String(value).toLowerCase().replace(/[-_]/g, '');
  if (['page', 'pages', 'split'].includes(mode)) out.split = true;
  else if (['scan', 'scans'].includes(mode)) out.splitScans = true;
  else if (mode === 'patcht') out.splitPatchT = true;
  else errors.split = 'Use true, an integer page count, "pages", "scans" or "patcht".';
}

function normalizeEncryption(value) {
  if (!isPlainObject(value)) throw new ValidationError({ encryption: 'Must be an object.' });
  const errors = {};
  const permissions = { ...(isPlainObject(value.permissions) ? value.permissions : {}) };
  for (const p of PERMISSIONS) if (p in value) permissions[p] = value[p];
  for (const k of Object.keys(value)) {
    if (!['userPassword', 'ownerPassword', 'permissions', ...PERMISSIONS].includes(k)) {
      errors[`encryption.${k}`] = 'Unknown encryption option.';
    }
  }
  for (const k of ['userPassword', 'ownerPassword']) {
    const v = value[k];
    if (v !== undefined && v !== null && (typeof v !== 'string' || v.length > 128 || /[\x00-\x1F\x7F]/.test(v))) {
      errors[`encryption.${k}`] = 'Must be at most 128 printable characters.';
    }
  }
  if (value.userPassword == null && value.ownerPassword == null) errors.encryption = 'Set userPassword and/or ownerPassword.';
  for (const [k, v] of Object.entries(permissions)) {
    if (!PERMISSIONS.includes(k) || typeof v !== 'boolean') errors[`encryption.${k}`] = 'Unknown permission or not a boolean.';
  }
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return { userPassword: value.userPassword ?? null, ownerPassword: value.ownerPassword ?? null, permissions };
}

function encryptionXml(enc) {
  const esc = (s) =>
    String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]);
  const element = (k) => k[0].toUpperCase() + k.slice(1);
  let xml = '<?xml version="1.0" encoding="utf-8"?>\n<PdfEncryption>\n  <EncryptPdf>true</EncryptPdf>\n';
  if (enc.userPassword != null) xml += `  <UserPassword>${esc(enc.userPassword)}</UserPassword>\n`;
  if (enc.ownerPassword != null) xml += `  <OwnerPassword>${esc(enc.ownerPassword)}</OwnerPassword>\n`;
  for (const p of PERMISSIONS) {
    const allowed = enc.permissions[p] ?? true;
    xml += `  <${element(p)}>${allowed ? 'true' : 'false'}</${element(p)}>\n`;
  }
  return xml + '</PdfEncryption>\n';
}

function checkText(value, max, multiline) {
  if (typeof value !== 'string') return 'Must be a string.';
  if ([...value].length > max) return `Must be at most ${max} characters.`;
  const re = multiline ? /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/ : /[\x00-\x1F\x7F]/;
  return re.test(value) ? 'Contains control characters.' : null;
}

function checkValue(spec, def, value) {
  switch (def.type) {
    case 'flag':
      return value === true ? null : 'Must be true or false.';
    case 'integer': {
      let v = value;
      if (typeof v === 'string' && /^-?\d+$/.test(v)) v = Number(v);
      if (!Number.isInteger(v)) return 'Must be an integer.';
      if (v < def.min || v > def.max) return `Must be between ${def.min} and ${def.max}.`;
      return null;
    }
    case 'enum':
      return typeof value === 'string' && def.values.includes(value) ? null : `Allowed values: ${def.values.join(', ')}.`;
    case 'pageSize':
      if (typeof value !== 'string') return 'Must be a string.';
      return spec.pageSizes.includes(value) || PAGE_SIZE_DIMENSION.test(value)
        ? null
        : `Use ${spec.pageSizes.join(', ')} or a size like 210x297mm / 8.5x11in.`;
    case 'ocrLang':
      return typeof value === 'string' && OCR_LANG.test(value) ? null : 'Use ISO 639-2 codes joined with "+", e.g. eng+fra.';
    case 'component':
      return typeof value === 'string' && new RegExp(def.pattern).test(value) ? null : 'Unknown component (e.g. ocr-eng, generic-import).';
    case 'emailList':
      if (typeof value !== 'string' || value === '') return 'Must be a comma-separated list of addresses.';
      return value.split(',').every((a) => EMAIL.test(a.trim())) ? null : 'Invalid email address.';
    case 'filename':
      return typeof value === 'string' && FILENAME.test(value) ? null : 'Must be a plain file name with an extension (no directories).';
    case 'text':
    case 'secret':
      return checkText(value, def.maxLength, false);
    case 'multilineText':
      return checkText(value, def.maxLength, true);
    case 'path':
    case 'pathList':
      if (typeof value !== 'string' || value === '') return 'Must be a non-empty path.';
      return /[\x00-\x1F\x7F]/.test(value) ? 'Contains control characters.' : null;
    default:
      return 'Unsupported option type.';
  }
}

/** Throws ValidationError when canonical options are invalid. */
function validate(spec, options) {
  const errors = {};
  const exclusive = {};
  for (const [key, value] of Object.entries(options)) {
    const def = spec.option(key);
    if (!def) {
      errors[key] = 'Unknown option.';
      continue;
    }
    const error = checkValue(spec, def, value);
    if (error) {
      errors[key] = error;
      continue;
    }
    if (def.exclusive) (exclusive[def.exclusive] ||= []).push(key);
    for (const other of def.conflicts || []) if (options[other] !== undefined) errors[key] = `Cannot be combined with ${other}.`;
    for (const req of def.requires || []) if (options[req] === undefined) errors[key] = `Requires ${req}.`;
  }
  for (const [group, keys] of Object.entries(exclusive)) {
    if (keys.length > 1) errors[group] = `Only one of ${keys.join(', ')} may be used.`;
  }
  if (Object.keys(errors).length) throw new ValidationError(errors);
}

/**
 * Rejects options a remote client may not set (agent policy column of the spec).
 * features: { email, install, profiles } from the agent configuration.
 */
function checkPolicy(spec, options, features = {}) {
  const errors = {};
  for (const key of Object.keys(options)) {
    const def = spec.option(key);
    if (!def) continue;
    if (def.agent === 'internal') errors[key] = 'Set by the agent; clients cannot set it.';
    else if (def.agent === 'deny') errors[key] = 'Not available through the agent (interactive option).';
    else if (def.agent === 'config' && !features[def.capability]) {
      errors[key] = `Disabled in the agent configuration (features.${def.capability}).`;
    }
  }
  if (Object.keys(errors).length) {
    const err = new ValidationError(errors);
    err.code = 'POLICY_VIOLATION';
    err.status = 403;
    throw err;
  }
}

/** Canonical options -> argv. Valued options always use --long=value (see CommandBuilder.php). */
function build(spec, options) {
  const argv = [];
  for (const def of spec.options) {
    if (!(def.key in options)) continue;
    const value = options[def.key];
    if (def.type === 'flag') {
      if (value === true) argv.push(def.long);
      continue;
    }
    argv.push(`${def.long}=${typeof value === 'boolean' ? String(value) : String(value)}`);
  }
  return argv;
}

/** Output base name (without extension); placeholders are expanded by NAPS2. */
// Names Windows cannot create files with, with or without an extension (CON, nul.txt, COM1...).
const RESERVED_NAME = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;

/** Why an output file name is not usable, or null. Mirrors LocalTransport::baseNameError() in PHP. */
function baseNameError(base) {
  if (base.trim() === '') return 'Enter a file name, or leave it empty for the default.';
  if (base.length > 150) return 'Use at most 150 characters.';
  const bad = [...new Set(base.match(/[^\p{L}\p{N} ._()\-$]/gu) || [])];
  if (bad.length) {
    return `Remove ${bad.map((c) => (c === ' ' ? 'space' : `"${c}"`)).join(' ')}. Use letters, numbers, spaces, . _ - ( ) and date placeholders such as $(YYYY).`;
  }
  if (base.startsWith('.')) return 'The name cannot start with a dot.';
  if (/[. ]$/.test(base) || /^ /.test(base)) return 'The name cannot start or end with a space, or end with a dot.';
  if (RESERVED_NAME.test(base)) return `"${base}" is reserved by Windows. Choose another name.`;
  return null;
}

function baseName(filename) {
  if (!filename) return 'scan';
  const base = String(filename)
    .replace(/\\/g, '/')
    .split('/')
    .pop()
    .replace(/\.(pdf|jpe?g|png|bmp|tiff?)$/i, '');
  const problem = baseNameError(base);
  if (problem) throw new ValidationError({ filename: problem });
  return base;
}

module.exports = {
  ValidationError,
  normalize,
  validate,
  checkPolicy,
  build,
  baseName,
  baseNameError,
  encryptionXml,
  PERMISSIONS,
};
