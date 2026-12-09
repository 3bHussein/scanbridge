'use strict';

/**
 * Interprets NAPS2.Console output. Mirrors src/Naps2/OutputParser.php.
 * NAPS2 exits 0 on argument errors / unsupported drivers and 1 on runtime errors.
 */

function sanitize(text) {
  return String(text)
    .replace(/(Path:\s*).*$/gm, '$1[file]')
    .replace(/(to\s+)([A-Za-z]:\\|\/)\S.*$/gm, '$1[file]')
    .replace(/[A-Za-z]:\\[^\s"'<>|]*/g, '[path]')
    .replace(/(?<![\w.:/])\/(?:[\w.-]+\/)+[\w.-]*/g, '[path]');
}

function progress(spec, line) {
  const trimmed = String(line).trim();
  for (const p of spec.progress) {
    const m = p.regex.exec(trimmed);
    if (m) {
      return {
        type: p.event,
        message: sanitize(trimmed),
        current: m[1] !== undefined ? Number(m[1]) : null,
        total: m[2] !== undefined ? Number(m[2]) : null,
      };
    }
  }
  return null;
}

function error(spec, output, exitCode) {
  const sanitized = sanitize(output);
  for (const m of spec.messages) {
    if (!m.regex.test(output)) continue;
    if (m.code === 'INVALID_ARGUMENTS') {
      const match = /ERROR\(S\):\s*\r?\n\s*(.+)/.exec(output);
      return {
        code: m.code,
        message: match ? `NAPS2 rejected the arguments: ${sanitize(match[1].trim())}` : 'NAPS2 rejected the arguments.',
      };
    }
    if ((m.code === 'NO_PAGES' || m.failureOnly) && exitCode === 0) continue;
    if (m.message) return { code: m.code, message: m.message };
    const line = output.split(/\r?\n/).find((l) => m.regex.test(l));
    return { code: m.code, message: line ? sanitize(line.trim()) : 'NAPS2 reported an error.' };
  }
  if (exitCode !== 0) {
    const lines = sanitized
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    return { code: 'NAPS2_ERROR', message: lines.length ? lines[lines.length - 1] : 'NAPS2 failed.' };
  }
  return null;
}

function deviceNames(output) {
  return [
    ...new Set(
      String(output)
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean),
    ),
  ];
}

module.exports = { sanitize, progress, error, deviceNames };
