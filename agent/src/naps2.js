'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');

const FLATPAK_ID = 'com.naps2.Naps2';

/** Command prefix (argv) for NAPS2.Console on this OS. Mirrors ExecutableLocator.php. */
function candidates(platform, env = process.env) {
  const pathDirs = (env.PATH || env.Path || '').split(path.delimiter).filter(Boolean);
  const list = [];
  if (platform === 'windows') {
    for (const v of ['ProgramFiles', 'ProgramW6432', 'ProgramFiles(x86)']) {
      if (env[v]) list.push([path.win32.join(env[v], 'NAPS2', 'NAPS2.Console.exe')]);
    }
    if (env.LOCALAPPDATA) list.push([path.win32.join(env.LOCALAPPDATA, 'Programs', 'NAPS2', 'NAPS2.Console.exe')]);
    for (const d of pathDirs) list.push([path.win32.join(d, 'NAPS2.Console.exe')]);
  } else if (platform === 'macos') {
    list.push(['/Applications/NAPS2.app/Contents/MacOS/NAPS2', 'console']);
    if (env.HOME) list.push([path.posix.join(env.HOME, 'Applications/NAPS2.app/Contents/MacOS/NAPS2'), 'console']);
  } else {
    for (const d of [...pathDirs, '/usr/bin', '/usr/local/bin', '/opt/naps2']) list.push([path.posix.join(d, 'naps2'), 'console']);
    for (const d of [...pathDirs, '/usr/bin']) list.push([path.posix.join(d, 'flatpak'), 'run', FLATPAK_ID, 'console']);
  }
  const seen = new Set();
  return list.filter((c) => {
    const k = c.join('\0');
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function fromPath(p) {
  const base = path.basename(p).toLowerCase();
  if (base === 'naps2.app') return [path.join(p, 'Contents', 'MacOS', 'NAPS2'), 'console'];
  if (base === 'naps2') return [p, 'console'];
  return [p];
}

function locate(platform, configured, env = process.env) {
  if (Array.isArray(configured) && configured.length) return configured.map(String);
  if (typeof configured === 'string' && configured) return fromPath(configured);
  if (env.SCANBRIDGE_NAPS2) {
    try {
      const parsed = JSON.parse(env.SCANBRIDGE_NAPS2);
      if (Array.isArray(parsed) && parsed.length) return parsed.map(String);
    } catch {
      /* plain path */
    }
    return fromPath(env.SCANBRIDGE_NAPS2);
  }
  for (const c of candidates(platform, env)) {
    try {
      if (fs.statSync(c[0]).isFile()) return c;
    } catch {
      /* next */
    }
  }
  return null;
}

/**
 * Runs NAPS2 without a shell. Returns { promise, cancel }.
 * promise resolves { exitCode, stdout, stderr, cancelled, timedOut }.
 */
function run(command, args, { timeoutMs = 600000, onLine, cwd } = {}) {
  const child = spawn(command[0], [...command.slice(1), ...args], {
    shell: false,
    windowsHide: true,
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  let buffer = '';
  let cancelled = false;
  let timedOut = false;

  const kill = () => {
    if (child.exitCode !== null) return;
    if (process.platform === 'win32' && child.pid) {
      execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
    } else {
      child.kill('SIGTERM');
      setTimeout(() => child.exitCode === null && child.kill('SIGKILL'), 3000).unref();
    }
  };

  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
    if (!onLine) return;
    buffer += chunk;
    let idx;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, idx).replace(/\r$/, '');
      buffer = buffer.slice(idx + 1);
      if (line) onLine(line);
    }
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });

  const timer = setTimeout(() => {
    timedOut = true;
    kill();
  }, timeoutMs);

  const promise = new Promise((resolve, reject) => {
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (onLine && buffer.trim()) onLine(buffer.replace(/\r$/, ''));
      resolve({ exitCode: code ?? -1, stdout, stderr, cancelled, timedOut });
    });
  });

  return {
    promise,
    cancel() {
      cancelled = true;
      kill();
    },
  };
}

module.exports = { candidates, locate, run, fromPath };
