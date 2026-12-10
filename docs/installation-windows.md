# Installing on Windows

Windows 10 and 11 (x64) are supported. NAPS2 offers the **WIA**, **TWAIN** and **eSCL** drivers on Windows.

## 1. NAPS2

Download the installer from <https://www.naps2.com/download> and run it. The default location is
`C:\Program Files\NAPS2\NAPS2.Console.exe`, which ScanBridge finds automatically (it also checks
`Program Files (x86)`, `%LOCALAPPDATA%\Programs\NAPS2` and your `PATH`).

Check it from PowerShell:

```powershell
& "C:\Program Files\NAPS2\NAPS2.Console.exe" --listdevices --driver wia
```

For OCR, install the languages you need once:

```powershell
& "C:\Program Files\NAPS2\NAPS2.Console.exe" --install ocr-eng
```

## 2. ScanBridge agent (each user's computer)

Download `scanbridge-agent-windows-x64.exe` from the [releases page](https://github.com/tahir242/scanbridge/releases)
and **double-click it**. That is the whole installation. It takes a few seconds and needs no
administrator rights, no Node.js and no scripts. It:

1. copies itself to `%LOCALAPPDATA%\Programs\ScanBridge\scanbridge-agent.exe`, as a copy that runs
   in the background without a console window;
2. starts automatically when the user signs in (an entry under `HKCU\…\CurrentVersion\Run`), in the
   user's own session, which WIA and TWAIN drivers need;
3. adds **ScanBridge Agent** to *Settings → Apps*, where it can be uninstalled;
4. starts the agent and checks that it answers. If NAPS2 is missing, it says so and opens the
   NAPS2 download page.

Double-clicking a newer version later upgrades it in place. An older installation made with the
previous `install-windows.ps1` script is replaced, and its scheduled task removed.

Windows SmartScreen may warn that the file is from an unknown publisher, because the executable is
not code-signed yet. Choose *More info → Run anyway*.

**Uninstall:** *Settings → Apps → ScanBridge Agent → Uninstall*, or `scanbridge-agent-windows-x64.exe uninstall`.
Paired sites and settings are kept in `%APPDATA%\ScanBridge` unless you add `--purge`.

**Commands** still work from a terminal with the downloaded file (the installed copy runs without a
console, so it prints nothing):

```powershell
.\scanbridge-agent-windows-x64.exe status    # installed? running? NAPS2 found?
.\scanbridge-agent-windows-x64.exe doctor    # lists scanners for every driver
```

### Deploying to many computers (IT)

Install silently, and optionally allow only your own sites to ask for pairing:

```powershell
scanbridge-agent-windows-x64.exe install --quiet --origins https://app.example.com
```

Alternatively, put a `scanbridge-agent.json` next to the executable on the share you install from.
The installer merges it into each user's `%APPDATA%\ScanBridge\agent.json`. It accepts any
[configuration](agent.md#configuration) key, for example:

```json
{ "allowedOrigins": ["https://app.example.com"], "port": 17821 }
```

`tokens` in that file are ignored: tokens are created on each computer. Invalid settings abort the
installation before anything changes. The uninstall entry also has a `QuietUninstallString`
(`… uninstall --quiet`) for software-management tools.

**With Node.js** (18.17 or newer): `npm install -g @scanbridge/agent`, then `scanbridge-agent start`.
`install` is only for the standalone executable.

Configuration lives in `%APPDATA%\ScanBridge\agent.json`. In the background, the log is
`%APPDATA%\ScanBridge\agent.log` (see [agent.md](agent.md)).

## 3. PHP

Install PHP 8.1+ (for example with XAMPP) and Composer, then `composer require scanbridge/scanbridge`.

If PHP itself should run NAPS2 (server-side scanning), the account running PHP must be able to start
`NAPS2.Console.exe` and reach the scanner. Apache or IIS running as a service usually **cannot** reach
USB scanners. In that case, run the agent in the user's session and use the agent transport:

```powershell
scanbridge-agent token create --name my-php-app
```

```php
$scanner = Scanner::connect(['transport' => 'agent', 'agent' => ['token' => getenv('SCANBRIDGE_AGENT_TOKEN')]]);
```

## Troubleshooting

| Symptom | Fix |
|---|---|
| `DEVICE_NOT_FOUND` | Run `scanbridge-agent doctor`; try the other driver (TWAIN vs WIA). Device names match partially and case-insensitively. |
| `SOURCE_UNSUPPORTED` with feeder/duplex | WIA may not expose the feeder for some models; try `twain`. |
| Browser shows "Agent not running" | Check `http://127.0.0.1:17821/v1/status` in the browser; check firewall or antivirus rules for local ports. |
| Chrome blocks the request from an `https://` site | Chrome's Private Network Access rules apply; the agent answers the preflight. Update Chrome and make sure the site is served over HTTPS. |
