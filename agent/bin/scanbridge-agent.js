#!/usr/bin/env node
'use strict';

const path = require('node:path');
const { Config, defaultConfigPath, validateOrigin } = require('../src/config');
const { createLogger } = require('../src/logger');
const { loadSpec, currentPlatform } = require('../src/spec');
const naps2 = require('../src/naps2');
const { Auth } = require('../src/auth');
const { Engine } = require('../src/engine');
const { createServer } = require('../src/server');
const installer = require('../src/installer');

const VERSION = require('../package.json').version;

const HELP = `ScanBridge agent ${VERSION} — local scanning service for NAPS2

Usage: scanbridge-agent [command] [options]

Commands:
  install                       Install for this user: start at login, run in the background,
                                add an uninstall entry, start now (default when the standalone
                                executable is opened by double-click)
    --origins <a,b>             Only these sites may ask to pair (e.g. https://app.example.com)
    --quiet                     No messages, no browser window (for IT deployment)
    --no-start                  Install without starting the agent now
  uninstall [--purge]           Remove the installed agent (--purge also deletes settings)
  status                        Show whether the agent is installed and running
  start [--background]          Start the agent in this window (default after install)
  doctor                        Check NAPS2 and list scanners for every driver
  token create --name <n>       Create a token for a server/CLI client (printed once)
  token list                    List tokens
  token revoke <id>             Revoke a token
  origins add <origin>          Allow an origin to pair (e.g. https://app.example.com)
  origins remove <origin>       Remove an allowed origin
  origins list                  List allowed origins
  config path                   Print the configuration file path
  version                       Print the version

Options:
  --config <file>               Configuration file (default: ${defaultConfigPath()})
  --port <port>                 Port (default 17821)
  --naps2 <path>                NAPS2 console path
  --log-level <level>           debug | info | warn | error
`;

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=', 2);
      args[k] = v !== undefined ? v : argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    } else args._.push(a);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  // Opening the downloaded standalone executable (double-click) installs it.
  const doubleClicked = args._.length === 0 && isStandalone() && !installer.isInstalledCopy();
  const [command = doubleClicked ? 'install' : 'start', sub, arg] = args._;
  if (args.help || command === 'help') return console.log(HELP);
  if (command === 'version' || args.version) return console.log(VERSION);

  if (command === 'install') return runInstall(args, doubleClicked);
  if (command === 'uninstall') return installer.uninstall({ quiet: Boolean(args.quiet), purge: Boolean(args.purge) });
  if (command === 'status') {
    const s = await installer.status();
    console.log(`Installed: ${s.installed ? s.exe : 'no'}`);
    console.log(`Running:   ${s.running ? `yes, version ${s.running.version} on port ${s.port}${s.running.naps2?.found ? `, NAPS2 ${s.running.naps2.version || ''}` : ', NAPS2 NOT FOUND'}` : 'no'}`);
    console.log(`Settings:  ${s.config}`);
    return;
  }

  const overrides = {};
  if (args.port) overrides.port = Number(args.port);
  if (args.naps2) overrides.naps2 = args.naps2;
  if (args['log-level']) overrides.logLevel = args['log-level'];
  const config = Config.load(args.config ? path.resolve(args.config) : defaultConfigPath(), overrides);
  const background = command === 'start' && Boolean(args.background);
  const logFile = config.get('logFile') || (background ? backgroundLogFile(config.file) : null);
  const logger = createLogger({ level: config.get('logLevel'), file: logFile });

  if (command === 'config' && sub === 'path') return console.log(config.file);

  if (command === 'token') {
    const auth = new Auth(config, logger);
    if (sub === 'create') {
      const { token, id } = auth.createToken({ name: args.name || 'server', origin: null });
      console.log(`Token ${id} created. Store it securely; it is shown only once:\n\n  ${token}\n`);
      console.log('Use it in PHP: Scanner::connect([\'transport\' => \'agent\', \'agent\' => [\'token\' => getenv(\'SCANBRIDGE_AGENT_TOKEN\')]])');
      return;
    }
    if (sub === 'list') {
      for (const t of config.get('tokens')) console.log(`${t.id}\t${t.origin || '(server)'}\t${t.name}\tcreated ${t.createdAt}\tlast used ${t.lastUsedAt || 'never'}`);
      return;
    }
    if (sub === 'revoke' && arg) return console.log(auth.revoke(arg) ? 'Revoked.' : 'No such token.');
    return console.log(HELP);
  }

  if (command === 'origins') {
    const origins = config.data.allowedOrigins;
    if (sub === 'list') return console.log(origins.join('\n') || '(any origin may request pairing)');
    if (!arg || !validateOrigin(arg)) throw new Error('Give an origin like https://app.example.com');
    if (sub === 'add' && !origins.includes(arg)) origins.push(arg);
    if (sub === 'remove') config.data.allowedOrigins = origins.filter((o) => o !== arg);
    config.save();
    return console.log('Saved.');
  }

  const spec = loadSpec();
  const platform = currentPlatform();
  const cmd = naps2.locate(platform, config.get('naps2'));

  if (command === 'doctor') {
    console.log(`Platform: ${platform}`);
    if (!cmd) return console.log('NAPS2: NOT FOUND — install it from https://www.naps2.com or pass --naps2 <path>');
    console.log(`NAPS2: ${cmd.join(' ')}`);
    const v = await naps2.run(cmd, ['--version'], { timeoutMs: 60000 }).promise;
    const version = /NAPS2(?:\.Console)?\s+v?(\d+\.\d+(?:\.\d+)?)/i.exec(v.stdout + v.stderr);
    console.log(`Version: ${version ? version[1] : 'unknown'}`);
    for (const driver of spec.drivers(platform)) {
      const r = await naps2.run(cmd, ['--listdevices', `--driver=${driver}`], { timeoutMs: 120000 }).promise;
      const lines = r.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      console.log(`  ${driver}: ${lines.length ? lines.join(', ') : '(no devices)'}`);
    }
    return;
  }

  if (command !== 'start') return console.log(HELP);

  const auth = new Auth(config, logger);
  const engine = new Engine({ spec, config, logger, platform, command: cmd });
  await engine.init();
  const server = createServer({ config, auth, engine, logger, version: VERSION });

  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
      // Started twice (login item + manual start): the copy already running keeps serving.
      logger.info('agent.already_running', { port: config.get('port') });
      if (!background) console.error(`Port ${config.get('port')} is in use: is another ScanBridge agent already running? (scanbridge-agent status)`);
      process.exit(background ? 0 : 1);
    }
    logger.error('server.error', { error: e.message });
    process.exit(1);
  });
  server.listen(config.get('port'), config.get('host'), () => {
    logger.notice(`ScanBridge agent ${VERSION} listening on http://${config.get('host')}:${config.get('port')}`);
    logger.notice(engine.naps2Info.found ? `NAPS2 ${engine.naps2Info.version || ''} ready (${platform}).` : 'WARNING: NAPS2 not found — scanning is unavailable.');
    logger.info('agent.started', { port: config.get('port'), platform, naps2: engine.naps2Info });
  });

  const stop = async () => {
    logger.info('agent.stopping');
    server.close();
    await engine.shutdown();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

/** True inside the standalone executable (Node single executable application). */
function isStandalone() {
  try {
    return require('node:sea').isSea();
  } catch {
    return false;
  }
}

/**
 * Log file for background runs (no console). macOS needs none: the LaunchAgent sends output to
 * ~/Library/Logs/ScanBridge. The file is rotated at 5 MB, keeping one old copy.
 */
function backgroundLogFile(configFile) {
  if (process.platform === 'darwin' || !configFile) return null;
  const fs = require('node:fs');
  const file = path.join(path.dirname(configFile), 'agent.log');
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.statSync(file).size > 5 * 1024 * 1024) fs.renameSync(file, `${file}.1`);
  } catch {
    /* no log yet */
  }
  return file;
}

async function runInstall(args, doubleClicked) {
  if (!isStandalone()) {
    // Under npm, process.execPath is node itself, not the agent.
    throw new Error('"install" works with the standalone executable from the releases page. With npm, start "scanbridge-agent start" at login (see docs/agent.md).');
  }
  const quiet = Boolean(args.quiet);
  const origins = typeof args.origins === 'string' ? args.origins.split(',').map((s) => s.trim()).filter(Boolean) : [];
  try {
    await installer.install({ version: VERSION, origins, port: args.port, quiet, start: !args['no-start'] });
    if (doubleClicked) await pause('\nDone. You can close this window.', 15000);
  } catch (e) {
    if (!doubleClicked) throw e;
    console.error(`\nInstallation failed: ${e.message}`);
    await pause('Press Enter to close this window.', 0);
    process.exit(1);
  }
}

/** Keeps a double-clicked console window open long enough to read (Enter closes it). */
function pause(message, ms) {
  console.log(message);
  if (!process.stdin.isTTY) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      process.stdin.pause();
      resolve();
    };
    if (ms) setTimeout(done, ms).unref();
    process.stdin.resume();
    process.stdin.once('data', done);
  });
}

main().catch((e) => {
  console.error(`Error: ${e.message}`);
  process.exit(1);
});
