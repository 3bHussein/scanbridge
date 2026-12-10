# ScanBridge agent

A small HTTP service that runs on the computer the scanner is connected to. It is written in Node.js
with no dependencies and is also released as single-file executables. It listens on `127.0.0.1:17821`
only and runs NAPS2.Console on behalf of paired websites and token-holding servers.

## CLI

```text
scanbridge-agent [command] [--config <file>] [--port <port>] [--naps2 <path>] [--log-level debug|info|warn|error]

  install [--origins <a,b>] [--quiet] [--no-start]
                                Install for this user (standalone executable only): start at
                                login, run in the background, uninstall entry, start now.
                                Default when the downloaded executable is opened without arguments.
  uninstall [--quiet] [--purge] Remove it (--purge also deletes settings and paired sites)
  status                        Installed? Running? NAPS2 found?
  start [--background]          Start the agent (default once installed, or under npm).
                                --background: log to agent.log next to the config file and exit
                                quietly if another copy already runs (used by the login entry)
  doctor                        Check NAPS2 and list scanners for every driver
  token create --name <n>       Create a token for a server/CLI client (printed once)
  token list | token revoke <id>
  origins add <origin> | origins remove <origin> | origins list
  config path                   Print the configuration file path
  version
```

## Configuration

The file location depends on the OS: `%APPDATA%\ScanBridge\agent.json`, `~/Library/Application Support/ScanBridge/agent.json`,
or `$XDG_CONFIG_HOME/scanbridge/agent.json`. Override it with `--config` or `SCANBRIDGE_AGENT_CONFIG`. The environment variables `SCANBRIDGE_AGENT_PORT`,
`SCANBRIDGE_AGENT_ORIGINS` (comma-separated) and `SCANBRIDGE_LOG_LEVEL` override the file.

`install` can set the configuration without editing it: `--origins` and `--port` are saved to it, and a
`scanbridge-agent.json` placed next to the downloaded executable is merged into it (except `tokens`).
Invalid values abort the installation before anything changes. Installed locations:

| OS | Program | Starts at login via | Uninstall |
|---|---|---|---|
| Windows | `%LOCALAPPDATA%\Programs\ScanBridge\scanbridge-agent.exe` (marked as a GUI program, so no console window) | `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` | *Settings → Apps*, or `uninstall` |
| macOS | `~/Library/Application Support/ScanBridge/scanbridge-agent` | LaunchAgent `com.scanbridge.agent` | `uninstall` |
| Linux | `~/.local/bin/scanbridge-agent` | systemd user unit, else XDG autostart | `uninstall` |

macOS and Linux installation is implemented and tested automatically but not yet verified on real machines.

```json
{
  "port": 17821,
  "allowedOrigins": ["https://app.example.com", "https://*.example.org"],
  "naps2": null,
  "tempDir": null,
  "logLevel": "info",
  "logFile": null,
  "notifications": true,
  "features": { "email": false, "install": false, "profiles": false },
  "limits": {
    "maxUploadBytes": 104857600, "maxJsonBytes": 1048576,
    "maxPagesPerSession": 500, "maxSessionsPerClient": 10, "maxJobsPerClient": 20,
    "scanTimeoutSeconds": 900, "convertTimeoutSeconds": 600, "convertConcurrency": 2,
    "jobTtlSeconds": 3600, "sessionTtlSeconds": 7200,
    "pairingCodeTtlSeconds": 120, "pairingMaxAttempts": 5
  }
}
```

- `allowedOrigins`: when empty, any website may *ask* to pair, but pairing still needs the 6-digit code shown on this computer.
  When set, only these origins may pair (`*.` matches subdomains).
- `features.email`: allows `email` options (the agent opens the user's mail client).
- `features.install`: allows `POST /v1/components` (downloading OCR languages).
- `features.profiles`: allows NAPS2 GUI profiles (`profile`), which can save files to locations chosen in the profile.
- The agent refuses to bind to a non-loopback host unless `"allowRemote": true` (not recommended: there is no TLS).

## Option policy

Every option in `spec/naps2-options.json` has an agent policy:
- `allow`: accepted from clients.
- `internal`: set by the agent itself (output path, `--force`, `--verbose`, `--noprofile`).
- `config`: allowed only when the matching `features.*` switch is on.
- `deny`: never accepted, because it reads or writes arbitrary paths, blocks on stdin, or opens a window. Examples: `output` paths, `--waitscan`, `--progress`.

Imports can only refer to files uploaded to the agent beforehand.

## REST API

All responses are JSON (except file and SSE responses). Errors look like `{ "error": { "code", "message", "errors"? } }`.
Authenticate with `Authorization: Bearer sbt_…`. Browser tokens only work from the origin they were issued to.
Server tokens (created with `token create`) are rejected when an `Origin` header is present.

| Method and path | Auth | Description |
|---|---|---|
| `GET /v1/status` | none | `{ name, version, apiVersion, paired, platform, naps2: { found, version } }` |
| `POST /v1/pair/request` | Origin | `{ clientName }` → `{ pairingId, expiresIn }`; the code appears on the agent's console and as a desktop notification. |
| `POST /v1/pair/confirm` | Origin | `{ pairingId, code }` → `{ token }` |
| `DELETE /v1/pair` | token | Revoke the current token. |
| `GET /v1/capabilities` | token | Platform, drivers, formats, page sizes, options with their policy, enabled features. |
| `GET /v1/devices?driver=wia` | token | `{ devices: [{ name, driver }] }` (default driver when omitted). |
| `POST /v1/uploads` | token | Raw body, `X-Filename` header (percent-encoded; malformed encoding → 400 `INVALID_HEADER`) → `{ id, name, size, type }`. PDF, JPEG, PNG, TIFF, BMP and GIF, checked by magic bytes. |
| `POST /v1/jobs` | token | `{ options, imports: [{ upload, slice? }] }` → `202 { job }`. A scan when there are no imports, otherwise an import/convert. |
| `GET /v1/jobs/:id?since=n` | token | `{ job: { id, status, events, files, error } }` |
| `GET /v1/jobs/:id/events` | token | Server-Sent Events: each progress event, then `job.completed`, `job.failed` or `job.cancelled`. |
| `GET /v1/jobs/:id/files/:index` | token | Download an output file. |
| `DELETE /v1/jobs/:id` | token | Cancel (kills the NAPS2 process tree). |
| `POST /v1/components` | token + `features.install` | `{ component: "ocr-eng" }` → job. |
| `POST /v1/sessions` | token | Create an editing session. |
| `GET` / `DELETE /v1/sessions/:id` | token | Get pages, or close the session. |
| `POST /v1/sessions/:id/scan` | token | `{ options }` → job; pages are appended. |
| `POST /v1/sessions/:id/import` | token | Raw body with `X-Filename`, optional `X-Import-Password` and `X-Import-Slice` → job. |
| `PUT /v1/sessions/:id/pages` | token | `{ pages: [{ id, rotation }] }`: reorder, rotate, delete (pages you leave out are deleted). |
| `GET /v1/sessions/:id/pages/:page` | token | Page image. |
| `PUT /v1/sessions/:id/pages/:page/image` | token | Raw JPEG or PNG body: replace the page with an edited image. The rotation is reset, the original DPI is written into the new image, and the original is kept. |
| `DELETE /v1/sessions/:id/pages/:page/image` | token | Undo all edits (restores the original image and rotation). |
| `POST /v1/sessions/:id/export` | token | `{ options }` → job producing the final document(s). |

Jobs: scans run one at a time (a scanner cannot be shared); conversions run `convertConcurrency` at a time.
Finished jobs, uploads and sessions are deleted after their TTL.

## Logs

The agent writes JSON lines to stdout (or `logFile`). Started with `--background` (as the login entry does), it
writes to `agent.log` next to the configuration file, rotated at 5 MB (macOS: `~/Library/Logs/ScanBridge/agent.log`). Tokens, passwords, pairing codes and authorization headers are redacted.
Temp paths are never returned to clients.

## Building the single executable

```bash
cd agent
npm run build:sea       # Node SEA → dist/scanbridge-agent(.exe); needs Node 20+ with SEA support
node scripts/build-sea.js --bundle-only   # dist/scanbridge-agent.bundle.js, for any Node 18.17+
```
