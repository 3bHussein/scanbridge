'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const installer = require('../src/installer');

/** A minimal PE32+ console executable header (enough for the subsystem patch). */
function fakePe() {
  const buf = Buffer.alloc(512, 0xab);
  buf.write('MZ', 0, 'latin1');
  buf.writeUInt32LE(0x80, 0x3c);
  buf.write('PE\0\0', 0x80, 'latin1');
  buf.writeUInt16LE(0x20b, 0x80 + 24);
  buf.writeUInt16LE(3, 0x80 + 24 + 68);
  return buf;
}
const subsystem = (buf) => buf.readUInt16LE(buf.readUInt32LE(0x3c) + 24 + 68);

/** Fake OS: a temp home, a downloaded executable, and recorded commands. */
function fakeSys(platform, { status = { name: 'scanbridge-agent', version: '9.9.9', naps2: { found: true, version: '8.6.1' } }, fail = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-install-'));
  const downloads = path.join(root, 'Downloads');
  fs.mkdirSync(downloads);
  const execPath = path.join(downloads, platform === 'win32' ? 'scanbridge-agent-windows-x64.exe' : 'scanbridge-agent');
  fs.writeFileSync(execPath, platform === 'win32' ? fakePe() : Buffer.from('ELF-or-Mach-O'));
  const sys = {
    platform,
    env: { LOCALAPPDATA: path.join(root, 'AppData', 'Local'), XDG_CONFIG_HOME: path.join(root, '.config') },
    home: root,
    uid: 501,
    pid: 4242,
    execPath,
    calls: [],
    spawned: [],
    lines: [],
    exec: async (cmd, args, opts = {}) => {
      sys.calls.push({ cmd, args, env: opts.env });
      const key = `${cmd} ${args.join(' ')}`;
      const f = Object.keys(fail).find((k) => key.startsWith(k));
      return f ? { code: 1, stdout: '', stderr: fail[f] } : { code: 0, stdout: '', stderr: '' };
    },
    spawnDetached: (cmd, args, opts = {}) => sys.spawned.push({ cmd, args, env: opts.env }),
    fetchStatus: async () => status,
    sleep: async () => {},
    log: (l) => sys.lines.push(l),
  };
  const configFile = path.join(root, 'config', 'agent.json');
  return { sys, root, configFile, downloads };
}

const regAdds = (sys) => sys.calls.filter((c) => c.cmd === 'reg.exe' && c.args[0] === 'add').map((c) => ({ key: c.args[1], name: c.args[3], type: c.args[5], data: c.args[7] }));

test('marks a Windows executable as a GUI program and changes nothing else', () => {
  const pe = fakePe();
  const out = installer.asWindowsGuiApp(pe);
  assert.equal(subsystem(pe), 3, 'input untouched');
  assert.equal(subsystem(out), 2);
  const diff = [...out].filter((b, i) => b !== pe[i]).length;
  assert.equal(diff, 1, 'only the subsystem byte differs');
  assert.throws(() => installer.asWindowsGuiApp(Buffer.from('#!/bin/sh\necho hi')), /Not a Windows executable/);
});

test('Windows: one step installs, registers autostart and uninstall entry, and starts', async () => {
  const { sys, configFile } = fakeSys('win32');
  const r = await installer.install({ version: '1.2.3', configFile }, sys);
  const lay = installer.layout(sys);

  assert.equal(r.exe, lay.exe);
  assert.ok(lay.exe.endsWith(path.join('Programs', 'ScanBridge', 'scanbridge-agent.exe')));
  assert.equal(subsystem(fs.readFileSync(lay.exe)), 2, 'installed copy runs without a console window');
  assert.equal(subsystem(fs.readFileSync(sys.execPath)), 3, 'download left as is');

  const adds = regAdds(sys);
  const run = adds.find((a) => a.key === installer.RUN_KEY);
  assert.deepEqual(run, { key: installer.RUN_KEY, name: 'ScanBridge Agent', type: 'REG_SZ', data: `"${lay.exe}" start --background` });
  const entry = Object.fromEntries(adds.filter((a) => a.key === installer.UNINSTALL_KEY).map((a) => [a.name, a.data]));
  assert.equal(entry.DisplayName, 'ScanBridge Agent');
  assert.equal(entry.DisplayVersion, '1.2.3');
  assert.equal(entry.UninstallString, `"${lay.exe}" uninstall`);
  assert.equal(entry.QuietUninstallString, `"${lay.exe}" uninstall --quiet`);
  assert.equal(entry.NoModify, '1');

  assert.ok(sys.calls.some((c) => c.cmd === 'schtasks.exe' && c.args.includes('/Delete')), 'old scheduled task removed');
  const stop = sys.calls.find((c) => c.cmd === 'powershell.exe');
  assert.equal(stop.env.SB_EXE, lay.exe, 'only the installed copy is stopped, path passed via env');
  assert.equal(stop.env.SB_SELF, '4242', 'never this process (the uninstaller may be the installed copy)');
  assert.match(stop.args.at(-1), /\$_\.Id -ne \[int\]\$env:SB_SELF/);
  assert.deepEqual(sys.spawned, [{ cmd: lay.exe, args: ['start', '--background'], env: undefined }]);
  assert.equal(r.running, true);
  assert.equal(r.naps2, true);
  assert.ok(sys.lines.some((l) => /is running on http:\/\/127\.0\.0\.1:17821/.test(l)));
});

test('Windows: installing again upgrades in place; uninstall removes everything but settings', async () => {
  const { sys, configFile } = fakeSys('win32');
  await installer.install({ version: '1.0.0', configFile }, sys);
  await installer.install({ version: '1.1.0', configFile }, sys);
  const lay = installer.layout(sys);
  assert.ok(fs.existsSync(lay.exe));
  assert.ok(!fs.existsSync(`${lay.exe}.new`));

  fs.mkdirSync(path.dirname(configFile), { recursive: true });
  fs.writeFileSync(configFile, '{}');
  sys.calls = [];
  await installer.uninstall({ configFile }, sys);
  assert.ok(!fs.existsSync(lay.dir), 'install folder removed');
  assert.ok(sys.calls.some((c) => c.cmd === 'reg.exe' && c.args[0] === 'delete' && c.args[1] === installer.RUN_KEY));
  assert.ok(sys.calls.some((c) => c.cmd === 'reg.exe' && c.args[0] === 'delete' && c.args[1] === installer.UNINSTALL_KEY));
  assert.ok(fs.existsSync(configFile), 'paired sites kept');

  await installer.uninstall({ configFile, purge: true }, sys);
  assert.ok(!fs.existsSync(configFile), '--purge deletes settings');
});

test('Windows: uninstalling from Settings (the installed copy itself) removes the folder now', async () => {
  const { sys, configFile, root } = fakeSys('win32');
  sys.env.TEMP = path.join(root, 'Temp');
  fs.mkdirSync(sys.env.TEMP);
  await installer.install({ configFile }, sys);
  const lay = installer.layout(sys);
  sys.execPath = lay.exe;
  assert.equal(installer.isInstalledCopy(sys), true);
  sys.calls = [];
  sys.spawned = [];
  await installer.uninstall({ configFile }, sys);

  assert.ok(!fs.existsSync(lay.dir), 'install folder removed while the uninstaller is still running');
  const leftovers = fs.readdirSync(sys.env.TEMP).filter((f) => /^scanbridge-agent-removed-\d+\.exe$/.test(f));
  assert.equal(leftovers.length, 1, 'running exe moved to the temp folder');
  const once = sys.calls.find((c) => c.cmd === 'reg.exe' && c.args[1] === installer.RUN_ONCE_KEY);
  assert.equal(once.args.at(-2), `cmd.exe /d /c del /f /q "${path.join(sys.env.TEMP, leftovers[0])}"`, 'deleted at next sign-in');
  assert.deepEqual(sys.spawned, [], 'no helper process');
  const stop = sys.calls.find((c) => c.cmd === 'powershell.exe');
  assert.equal(stop.env.SB_SELF, '4242', 'the uninstaller does not stop itself');
});

test('settings: sidecar file and --origins are merged; tokens are never copied; bad values abort', async () => {
  const { sys, configFile, downloads } = fakeSys('win32');
  fs.writeFileSync(
    path.join(downloads, installer.SIDECAR),
    JSON.stringify({ allowedOrigins: ['https://intranet.example.com'], notifications: false, tokens: [{ id: 'x' }] }),
  );
  await installer.install({ configFile, origins: ['https://app.example.com', 'https://intranet.example.com'] }, sys);
  const saved = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  assert.deepEqual(saved.allowedOrigins, ['https://intranet.example.com', 'https://app.example.com']);
  assert.equal(saved.notifications, false);
  assert.equal(saved.tokens, undefined);

  const before = fs.readFileSync(configFile, 'utf8');
  await assert.rejects(installer.install({ configFile, origins: ['not a url'] }, sys), /Invalid origin/);
  fs.writeFileSync(path.join(downloads, installer.SIDECAR), JSON.stringify({ port: 99999 }));
  await assert.rejects(installer.install({ configFile }, sys), /Invalid port/);
  assert.equal(fs.readFileSync(configFile, 'utf8'), before, 'settings untouched after a rejected install');
});

test('missing NAPS2: says so and opens the download page (not in quiet mode)', async () => {
  const { sys, configFile } = fakeSys('win32', { status: { name: 'scanbridge-agent', naps2: { found: false } } });
  const r = await installer.install({ configFile }, sys);
  assert.equal(r.naps2, false);
  assert.ok(sys.lines.some((l) => l.includes(installer.NAPS2_DOWNLOAD)));
  assert.ok(sys.spawned.some((s) => s.cmd === 'explorer.exe' && s.args[0] === installer.NAPS2_DOWNLOAD));

  const quiet = fakeSys('win32', { status: { name: 'scanbridge-agent', naps2: { found: false } } });
  await installer.install({ configFile: quiet.configFile, quiet: true }, quiet.sys);
  assert.deepEqual(quiet.sys.lines, []);
  assert.ok(!quiet.sys.spawned.some((s) => s.cmd === 'explorer.exe'));
});

test('an agent that does not answer is reported, not hidden', async () => {
  const { sys, configFile } = fakeSys('win32', { status: null });
  const r = await installer.install({ configFile }, sys);
  assert.equal(r.running, false);
  assert.ok(sys.lines.some((l) => /did not answer/.test(l)));
});

test('a failing registry write aborts with the reason', async () => {
  const { sys, configFile } = fakeSys('win32', { fail: { 'reg.exe add': 'Access is denied.' } });
  await assert.rejects(installer.install({ configFile }, sys), /Access is denied/);
});

test('macOS: LaunchAgent in the user session, quarantine flag removed', async () => {
  const { sys, configFile, root } = fakeSys('darwin');
  await installer.install({ configFile }, sys);
  const lay = installer.layout(sys);
  assert.equal(lay.exe, path.join(root, 'Library', 'Application Support', 'ScanBridge', 'scanbridge-agent'));
  const plist = fs.readFileSync(lay.plist, 'utf8');
  assert.match(plist, /<string>com\.scanbridge\.agent<\/string>/);
  assert.ok(plist.includes(`<string>${lay.exe}</string><string>start</string><string>--background</string>`));
  assert.ok(sys.calls.some((c) => c.cmd === 'xattr' && c.args.join(' ') === `-d com.apple.quarantine ${lay.exe}`));
  assert.ok(sys.calls.some((c) => c.cmd === 'launchctl' && c.args.join(' ') === `bootstrap gui/501 ${lay.plist}`));
  assert.equal(sys.spawned.length, 0, 'launchd starts it');

  await installer.uninstall({ configFile }, sys);
  assert.ok(!fs.existsSync(lay.plist) && !fs.existsSync(lay.exe));
  assert.ok(sys.calls.some((c) => c.cmd === 'launchctl' && c.args[0] === 'bootout'));
});

test('Linux: systemd user unit, or XDG autostart when systemd is unavailable', async () => {
  const { sys, configFile } = fakeSys('linux');
  const r = await installer.install({ configFile }, sys);
  const lay = installer.layout(sys);
  assert.equal(fs.readFileSync(lay.unit, 'utf8'), installer.linuxUnit(lay.exe));
  assert.match(installer.linuxUnit('/home/ann/.local/bin/scanbridge-agent'), /^ExecStart="\/home\/ann\/\.local\/bin\/scanbridge-agent" start --background$/m);
  assert.ok(sys.calls.some((c) => c.cmd === 'systemctl' && c.args.join(' ') === '--user enable --now scanbridge-agent.service'));
  assert.match(r.autostart, /systemd/);

  const noSystemd = fakeSys('linux', { fail: { 'systemctl --user show-environment': 'Failed to connect to bus' } });
  const r2 = await installer.install({ configFile: noSystemd.configFile }, noSystemd.sys);
  const lay2 = installer.layout(noSystemd.sys);
  assert.match(fs.readFileSync(lay2.desktop, 'utf8'), /Exec=".*scanbridge-agent" start --background/);
  assert.deepEqual(noSystemd.sys.spawned, [{ cmd: lay2.exe, args: ['start', '--background'], env: undefined }]);
  assert.match(r2.autostart, /XDG/);
});

test('generated service files escape what they embed', () => {
  assert.ok(installer.macPlist('/Users/a&b/<x>/agent', '/tmp/l').includes('/Users/a&amp;b/&lt;x&gt;/agent'));
  assert.ok(installer.linuxUnit('/home/a "b"/agent').includes('ExecStart="/home/a \\"b\\"/agent" start --background'));
});
