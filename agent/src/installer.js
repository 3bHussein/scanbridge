'use strict';

/**
 * Per-user self-installer for the standalone agent executable.
 *
 * Double-clicking the downloaded executable (or running `scanbridge-agent install`) copies it to a
 * per-user location, makes it start at logon in the user's own session (scanner drivers need it),
 * registers an uninstall entry and starts it. No administrator rights, scripts or services.
 *
 *   Windows  %LOCALAPPDATA%\Programs\ScanBridge\scanbridge-agent.exe, a copy whose PE subsystem is
 *            set to "Windows GUI" so it runs without a console window; HKCU Run entry; entry in
 *            Settings > Apps (HKCU Uninstall key).
 *   macOS    ~/Library/Application Support/ScanBridge/scanbridge-agent + LaunchAgent.
 *   Linux    ~/.local/bin/scanbridge-agent + systemd user unit (XDG autostart if systemd is missing).
 *
 * Every OS call goes through `sys` so tests can check the exact commands on any platform.
 * No shell is used: commands run from argv arrays; the one PowerShell call (removing the
 * Windows install folder after the uninstaller exits) receives the path in an environment variable.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFile, spawn } = require('node:child_process');
const { Config, defaultConfigPath, validateOrigin } = require('./config');

const APP_NAME = 'ScanBridge Agent';
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const RUN_ONCE_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce';
const UNINSTALL_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\ScanBridgeAgent';
const LEGACY_TASK = 'ScanBridge Agent'; // scheduled task created by the old install-windows.ps1
const MAC_LABEL = 'com.scanbridge.agent';
const LINUX_UNIT = 'scanbridge-agent.service';
const NAPS2_DOWNLOAD = 'https://www.naps2.com/download';
/** Optional settings file IT can place next to the downloaded executable. */
const SIDECAR = 'scanbridge-agent.json';

/** Real OS access. Tests pass their own object with the same shape. */
function realSys() {
  return {
    platform: process.platform,
    env: process.env,
    home: os.homedir(),
    uid: typeof process.getuid === 'function' ? process.getuid() : null,
    execPath: process.execPath,
    pid: process.pid,
    exec: (cmd, args, opts = {}) =>
      new Promise((resolve) => {
        execFile(cmd, args, { windowsHide: true, timeout: 60000, ...opts }, (err, stdout, stderr) =>
          resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout), stderr: String(stderr || (err && !stdout ? err.message : '')) }),
        );
      }),
    spawnDetached: (cmd, args, opts = {}) => {
      const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true, ...opts });
      child.on('error', () => {});
      child.unref();
    },
    fetchStatus: (port) =>
      new Promise((resolve) => {
        const req = http.get({ host: '127.0.0.1', port, path: '/v1/status', timeout: 1500 }, (res) => {
          let body = '';
          res.on('data', (c) => (body += c));
          res.on('end', () => {
            try {
              resolve(JSON.parse(body));
            } catch {
              resolve(null);
            }
          });
        });
        req.on('error', () => resolve(null));
        req.on('timeout', () => req.destroy());
      }),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    log: (line) => process.stdout.write(line + '\n'),
  };
}

/** Where the installed copy and its autostart entry live on this platform. */
function layout(sys) {
  const { platform, env, home } = sys;
  if (platform === 'win32') {
    const dir = path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Programs', 'ScanBridge');
    return { dir, exe: path.join(dir, 'scanbridge-agent.exe') };
  }
  if (platform === 'darwin') {
    const dir = path.join(home, 'Library', 'Application Support', 'ScanBridge');
    return {
      dir,
      exe: path.join(dir, 'scanbridge-agent'),
      plist: path.join(home, 'Library', 'LaunchAgents', `${MAC_LABEL}.plist`),
      log: path.join(home, 'Library', 'Logs', 'ScanBridge', 'agent.log'),
    };
  }
  const configHome = env.XDG_CONFIG_HOME || path.join(home, '.config');
  const dir = path.join(home, '.local', 'bin');
  return {
    dir,
    exe: path.join(dir, 'scanbridge-agent'),
    unit: path.join(configHome, 'systemd', 'user', LINUX_UNIT),
    desktop: path.join(configHome, 'autostart', 'scanbridge-agent.desktop'),
  };
}

/**
 * Returns a copy of a Windows executable marked as a GUI program (PE subsystem 2), so Windows
 * starts it without a console window. Everything else in the file is unchanged.
 */
function asWindowsGuiApp(buffer) {
  if (buffer.length < 0x40 || buffer.toString('latin1', 0, 2) !== 'MZ') throw new Error('Not a Windows executable.');
  const pe = buffer.readUInt32LE(0x3c);
  if (pe + 24 + 70 > buffer.length || buffer.toString('latin1', pe, pe + 4) !== 'PE\0\0') throw new Error('Not a Windows executable.');
  const optional = pe + 24;
  const magic = buffer.readUInt16LE(optional);
  if (magic !== 0x10b && magic !== 0x20b) throw new Error('Unknown executable format.');
  const out = Buffer.from(buffer);
  out.writeUInt16LE(2, optional + 68); // Subsystem: same offset in PE32 and PE32+
  return out;
}

const q = (s) => `"${s}"`;

function macPlist(exe, logFile) {
  const x = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- Written by "scanbridge-agent install". Remove with "scanbridge-agent uninstall". -->
<plist version="1.0">
<dict>
  <key>Label</key><string>${MAC_LABEL}</string>
  <key>ProgramArguments</key>
  <array><string>${x(exe)}</string><string>start</string><string>--background</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>${x(logFile)}</string>
  <key>StandardErrorPath</key><string>${x(logFile)}</string>
</dict>
</plist>
`;
}

function linuxUnit(exe) {
  // systemd needs a quoted path when it contains spaces; escape backslashes and quotes inside.
  const p = exe.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `# Written by "scanbridge-agent install". Remove with "scanbridge-agent uninstall".
# A user unit: scanners must be reached from the user's own session.
[Unit]
Description=ScanBridge scanning agent (NAPS2)
After=graphical-session.target network.target

[Service]
Type=simple
ExecStart="${p}" start --background
Restart=on-failure
RestartSec=3
NoNewPrivileges=true

[Install]
WantedBy=default.target
`;
}

function linuxDesktopEntry(exe) {
  return `[Desktop Entry]
Type=Application
Name=${APP_NAME}
Comment=Lets web pages scan with NAPS2 on this computer
Exec="${exe.replace(/"/g, '\\"')}" start --background
X-GNOME-Autostart-enabled=true
NoDisplay=true
`;
}

/** Reads the optional settings file next to the downloaded executable. */
function readSidecar(sourceExe) {
  const file = path.join(path.dirname(sourceExe), SIDECAR);
  if (!fs.existsSync(file)) return null;
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`${file} is not valid JSON: ${e.message}`);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(`${file} must contain a JSON object.`);
  return { file, data };
}

/**
 * Applies install-time settings (sidecar file, --origins, --port) to the agent's configuration
 * and saves it. Returns the loaded Config. Validation is Config.load()'s, so a bad value aborts.
 */
function applySettings({ configFile, sidecar, origins = [], port }) {
  for (const o of origins) if (!validateOrigin(o)) throw new Error(`Invalid origin: ${o} (use e.g. https://app.example.com)`);
  const existing = fs.existsSync(configFile) ? JSON.parse(fs.readFileSync(configFile, 'utf8')) : {};
  const next = { ...existing };
  if (sidecar) {
    for (const [k, v] of Object.entries(sidecar)) {
      if (k === 'allowedOrigins' && Array.isArray(v)) next.allowedOrigins = [...new Set([...(next.allowedOrigins || []), ...v])];
      else if (k === 'tokens') continue; // tokens are created on each computer, never copied around
      else next[k] = v;
    }
  }
  if (origins.length) next.allowedOrigins = [...new Set([...(next.allowedOrigins || []), ...origins])];
  if (port !== undefined) next.port = Number(port);
  if (JSON.stringify(next) !== JSON.stringify(existing)) {
    fs.mkdirSync(path.dirname(configFile), { recursive: true, mode: 0o700 });
    const tmp = `${configFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { mode: 0o600 });
    try {
      Config.load(tmp); // throws on invalid settings, before the real file is touched
    } catch (e) {
      fs.rmSync(tmp, { force: true });
      throw e;
    }
    fs.renameSync(tmp, configFile);
  }
  return Config.load(configFile);
}

async function stopInstalled(sys, lay) {
  if (sys.platform === 'win32') {
    // Only agents running from the install folder, and never this process: when Settings > Apps
    // runs the uninstaller, it is the installed copy itself.
    await sys.exec('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      'Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:SB_EXE -and $_.Id -ne [int]$env:SB_SELF } | Stop-Process -Force -ErrorAction SilentlyContinue',
    ], { env: { ...sys.env, SB_EXE: lay.exe, SB_SELF: String(sys.pid ?? process.pid) } });
  } else if (sys.platform === 'darwin') {
    if (sys.uid !== null) await sys.exec('launchctl', ['bootout', `gui/${sys.uid}/${MAC_LABEL}`]);
  } else {
    await sys.exec('systemctl', ['--user', 'stop', LINUX_UNIT]);
  }
}

async function copyExecutable(sys, lay, source) {
  fs.mkdirSync(lay.dir, { recursive: true });
  const tmp = `${lay.exe}.new`;
  let data = fs.readFileSync(source);
  if (sys.platform === 'win32') data = asWindowsGuiApp(data);
  // The old copy may take a moment to release its file lock after being stopped.
  for (let attempt = 0; ; attempt++) {
    try {
      fs.writeFileSync(tmp, data, { mode: 0o755 });
      fs.renameSync(tmp, lay.exe);
      break;
    } catch (e) {
      fs.rmSync(tmp, { force: true });
      if (attempt >= 10) throw new Error(`Could not replace ${lay.exe}: ${e.message}. Close the running agent and try again.`);
      await sys.sleep(500);
    }
  }
  if (sys.platform === 'darwin') await sys.exec('xattr', ['-d', 'com.apple.quarantine', lay.exe]); // downloaded-file flag
}

async function registerWindows(sys, lay, version) {
  const reg = (args) => sys.exec('reg.exe', args);
  const add = (key, name, type, data) => reg(['add', key, '/v', name, '/t', type, '/d', String(data), '/f']);
  const results = [
    await add(RUN_KEY, APP_NAME, 'REG_SZ', `${q(lay.exe)} start --background`),
    await add(UNINSTALL_KEY, 'DisplayName', 'REG_SZ', APP_NAME),
    await add(UNINSTALL_KEY, 'DisplayVersion', 'REG_SZ', version),
    await add(UNINSTALL_KEY, 'Publisher', 'REG_SZ', 'ScanBridge'),
    await add(UNINSTALL_KEY, 'InstallLocation', 'REG_SZ', lay.dir),
    await add(UNINSTALL_KEY, 'DisplayIcon', 'REG_SZ', lay.exe),
    await add(UNINSTALL_KEY, 'UninstallString', 'REG_SZ', `${q(lay.exe)} uninstall`),
    await add(UNINSTALL_KEY, 'QuietUninstallString', 'REG_SZ', `${q(lay.exe)} uninstall --quiet`),
    await add(UNINSTALL_KEY, 'URLInfoAbout', 'REG_SZ', 'https://github.com/tahir242/scanbridge'),
    await add(UNINSTALL_KEY, 'NoModify', 'REG_DWORD', 1),
    await add(UNINSTALL_KEY, 'NoRepair', 'REG_DWORD', 1),
    await add(UNINSTALL_KEY, 'EstimatedSize', 'REG_DWORD', Math.ceil(fs.statSync(lay.exe).size / 1024)),
  ];
  const failed = results.find((r) => r.code !== 0);
  if (failed) throw new Error(`Could not register the agent: ${failed.stderr.trim() || 'reg.exe failed'}`);
  // Upgrades from the old PowerShell script: its scheduled task would start a second copy.
  await sys.exec('schtasks.exe', ['/Delete', '/TN', LEGACY_TASK, '/F']);
}

async function registerMac(sys, lay) {
  fs.mkdirSync(path.dirname(lay.plist), { recursive: true });
  fs.mkdirSync(path.dirname(lay.log), { recursive: true });
  fs.writeFileSync(lay.plist, macPlist(lay.exe, lay.log));
  if (sys.uid === null) throw new Error('Cannot determine the user id for launchctl.');
  await sys.exec('launchctl', ['bootout', `gui/${sys.uid}/${MAC_LABEL}`]);
  const r = await sys.exec('launchctl', ['bootstrap', `gui/${sys.uid}`, lay.plist]);
  if (r.code !== 0) throw new Error(`launchctl could not start the agent: ${r.stderr.trim()}`);
}

/** Returns 'systemd' or 'xdg-autostart' (when no systemd user instance is available). */
async function registerLinux(sys, lay) {
  const probe = await sys.exec('systemctl', ['--user', 'show-environment']);
  if (probe.code === 0) {
    fs.mkdirSync(path.dirname(lay.unit), { recursive: true });
    fs.writeFileSync(lay.unit, linuxUnit(lay.exe));
    await sys.exec('systemctl', ['--user', 'daemon-reload']);
    const r = await sys.exec('systemctl', ['--user', 'enable', '--now', LINUX_UNIT]);
    if (r.code !== 0) throw new Error(`systemctl could not start the agent: ${r.stderr.trim()}`);
    return 'systemd';
  }
  fs.mkdirSync(path.dirname(lay.desktop), { recursive: true });
  fs.writeFileSync(lay.desktop, linuxDesktopEntry(lay.exe));
  return 'xdg-autostart';
}

function openUrl(sys, url) {
  if (sys.platform === 'win32') sys.spawnDetached('explorer.exe', [url]);
  else if (sys.platform === 'darwin') sys.spawnDetached('open', [url]);
  else sys.spawnDetached('xdg-open', [url]);
}

/**
 * Installs (or upgrades) the agent for the current user and starts it.
 * @returns {Promise<{exe: string, running: boolean, status: object|null, naps2: boolean, autostart: string}>}
 */
async function install(options = {}, sys = realSys()) {
  const { version = '0.0.0', origins = [], port, quiet = false, start = true, openNaps2Page = !quiet, configFile = defaultConfigPath(sys.env, sys.platform) } = options;
  const say = quiet ? () => {} : sys.log;
  const lay = layout(sys);
  const source = path.resolve(sys.execPath);

  const sidecar = readSidecar(source);
  if (sidecar) say(`Using settings from ${sidecar.file}`);
  const config = applySettings({ configFile, sidecar: sidecar?.data, origins, port });

  say(`Installing ${APP_NAME} ${version} to ${lay.dir}`);
  await stopInstalled(sys, lay);
  if (path.resolve(lay.exe) !== source) await copyExecutable(sys, lay, source);

  let autostart;
  if (sys.platform === 'win32') {
    await registerWindows(sys, lay, version);
    autostart = 'logon (Windows Run key)';
    if (start) sys.spawnDetached(lay.exe, ['start', '--background']);
  } else if (sys.platform === 'darwin') {
    await registerMac(sys, lay); // RunAtLoad starts it
    autostart = 'login (LaunchAgent)';
  } else {
    const how = await registerLinux(sys, lay);
    autostart = how === 'systemd' ? 'login (systemd user unit)' : 'desktop login (XDG autostart)';
    if (how !== 'systemd' && start) sys.spawnDetached(lay.exe, ['start', '--background']);
  }

  let status = null;
  if (start) {
    for (let i = 0; i < 30 && !status; i++) {
      status = await sys.fetchStatus(config.get('port'));
      if (!status) await sys.sleep(500);
    }
  }
  const naps2 = Boolean(status?.naps2?.found);
  if (start && !status) say('The agent was installed but did not answer yet. It starts automatically at the next login.');
  else if (start) say(`${APP_NAME} is running on http://127.0.0.1:${config.get('port')} and starts automatically at ${autostart}.`);
  if (start && status && !naps2) {
    say(`NAPS2 was not found. Install it from ${NAPS2_DOWNLOAD} (the agent picks it up automatically).`);
    if (openNaps2Page) openUrl(sys, NAPS2_DOWNLOAD);
  }
  return { exe: lay.exe, running: Boolean(status), status, naps2, autostart };
}

/** Removes the installed agent and its autostart entry. Settings are kept unless `purge`. */
async function uninstall(options = {}, sys = realSys()) {
  const { quiet = false, purge = false, configFile = defaultConfigPath(sys.env, sys.platform) } = options;
  const say = quiet ? () => {} : sys.log;
  const lay = layout(sys);
  await stopInstalled(sys, lay);
  if (sys.platform === 'win32') {
    await sys.exec('reg.exe', ['delete', RUN_KEY, '/v', APP_NAME, '/f']);
    await sys.exec('reg.exe', ['delete', UNINSTALL_KEY, '/f']);
    await sys.exec('schtasks.exe', ['/Delete', '/TN', LEGACY_TASK, '/F']);
    if (isInstalledCopy(sys) && fs.existsSync(lay.exe)) {
      // Settings > Apps runs the installed copy, and a running program cannot delete itself on
      // Windows. It can be renamed, though: move it to the temp folder, delete the install folder
      // now, and let Windows delete the leftover file at the next sign-in (HKCU RunOnce, no admin).
      const leftover = path.join(sys.env.TEMP || os.tmpdir(), `scanbridge-agent-removed-${Date.now()}.exe`);
      try {
        fs.renameSync(lay.exe, leftover);
        await sys.exec('reg.exe', ['add', RUN_ONCE_KEY, '/v', `ScanBridge cleanup ${Date.now()}`, '/t', 'REG_SZ', '/d', `cmd.exe /d /c del /f /q ${q(leftover)}`, '/f']);
      } catch {
        /* different drive: the folder below is then removed at the next sign-in instead */
        await sys.exec('reg.exe', ['add', RUN_ONCE_KEY, '/v', 'ScanBridge cleanup', '/t', 'REG_SZ', '/d', `cmd.exe /d /c rmdir /s /q ${q(lay.dir)}`, '/f']);
      }
    }
    fs.rmSync(lay.dir, { recursive: true, force: true });
  } else if (sys.platform === 'darwin') {
    fs.rmSync(lay.plist, { force: true });
    fs.rmSync(lay.exe, { force: true });
  } else {
    await sys.exec('systemctl', ['--user', 'disable', '--now', LINUX_UNIT]);
    fs.rmSync(lay.unit, { force: true });
    fs.rmSync(lay.desktop, { force: true });
    await sys.exec('systemctl', ['--user', 'daemon-reload']);
    fs.rmSync(lay.exe, { force: true });
  }
  if (purge) fs.rmSync(path.dirname(configFile), { recursive: true, force: true });
  say(`${APP_NAME} removed.${purge ? '' : ` Settings and paired sites are kept in ${configFile}.`}`);
}

/** Installation and runtime state, for `scanbridge-agent status`. */
async function status(options = {}, sys = realSys()) {
  const lay = layout(sys);
  const configFile = options.configFile || defaultConfigPath(sys.env, sys.platform);
  let port = 17821;
  try {
    port = Config.load(configFile).get('port');
  } catch {
    /* default port */
  }
  return { installed: fs.existsSync(lay.exe), exe: lay.exe, config: configFile, port, running: await sys.fetchStatus(port) };
}

/** True when this process is the installed copy. */
function isInstalledCopy(sys = realSys()) {
  const a = path.resolve(sys.execPath);
  const b = path.resolve(layout(sys).exe);
  return sys.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

module.exports = {
  install,
  uninstall,
  status,
  layout,
  isInstalledCopy,
  asWindowsGuiApp,
  macPlist,
  linuxUnit,
  linuxDesktopEntry,
  applySettings,
  realSys,
  SIDECAR,
  NAPS2_DOWNLOAD,
  RUN_KEY,
  RUN_ONCE_KEY,
  UNINSTALL_KEY,
};
