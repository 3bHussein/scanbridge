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

**Single executable (no Node.js needed).** Download `scanbridge-agent-windows-x64.exe` from the releases page, rename it to `scanbridge-agent.exe`, then:

```powershell
.\scanbridge-agent.exe doctor
.\scanbridge-agent.exe start
```

**Start at logon** (per user, no administrator rights):

```powershell
powershell -ExecutionPolicy Bypass -File agent\service\install-windows.ps1 -Exe .\scanbridge-agent.exe
```

This registers a scheduled task named "ScanBridge Agent" that runs in the user's session. WIA and TWAIN drivers generally need the interactive session, so do not run the agent as a Windows service under `LocalSystem`.
Remove it with `install-windows.ps1 -Uninstall`.

**With Node.js** (18.17 or newer): `npm install -g @scanbridge/agent`, then `scanbridge-agent start`.

Configuration lives in `%APPDATA%\ScanBridge\agent.json` (see [agent.md](agent.md)).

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
