# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).
The PHP package, the agent (`@scanbridge/agent`) and the browser SDK (`@scanbridge/client`) share one version number.

## [Unreleased]

### Added
- Local Python/Flask example for receiving and storing ScanBridge uploads.

## [1.2.0] - 2026-12-10

### Added
- Examples for **React** (Vite), **Next.js** (App Router), **Vue 3**, **vanilla JavaScript** (ES modules, no build) and **Express**, each tested with a real scanner, including a typed React wrapper (`ScanBridgeScanner.tsx`).
- Docs: using the scanner from any framework, and the upload contract for any backend.

### Changed
- README: ScanBridge is presented as browser scanning for any web stack; PHP and Laravel remain fully supported.

### Fixed
- `<scanbridge-scanner>` now fills the height you give it (for example `style="height:640px"`) instead of leaving an empty area below its panel.

## [1.1.0] - 2026-12-10

### Added
- **One-step agent installation.** Opening the downloaded agent (double-click on Windows) installs it for the current user without administrator rights. It runs in the background with no console window, starts at every login, appears in *Settings → Apps* on Windows for uninstalling, and starts right away. If NAPS2 is missing it says so and opens the NAPS2 download page. Opening a newer version upgrades it in place.
- Agent commands `install` (`--origins`, `--quiet`, `--no-start`), `uninstall` (`--quiet`, `--purge`), `status` and `start --background`. A `scanbridge-agent.json` next to the downloaded executable is merged into the settings, for IT deployment. Verified on Windows 10 with a real scanner. The macOS LaunchAgent and Linux systemd user unit setup is implemented and tested automatically, but not yet verified on real machines.
- UI `download-url` attribute. The "agent not detected" screen now links the Windows installer directly instead of the README.
- UI `simple` attribute: a guided layout for non-technical users (numbered steps, plain labels, advanced settings collapsed, output fixed to one PDF, no Download).
- UI `save-label` attribute and `saveHandler` property: a main button that hands the finished document to the page's own code, with progress and error toasts, and a `scanbridge:saved` event.
- UI `offline-help` attribute: the page's own instructions when the agent is not running.
- UI `pageCount` property and `save()` method.
- The UI recognises when Chrome/Edge "Local Network Access" blocks the page from reaching the agent, and tells the user how to allow it instead of saying the agent is not running.

### Fixed
- `Widget::render()`/`dialog()` passed on only the original attributes, so `simple`, `save-label`, `offline-help` (and the new `download-url`) set from PHP were dropped.

### Removed
- `agent/service/` (PowerShell install script, LaunchAgent and systemd templates): `scanbridge-agent install` does this now. Installing over an old scripted setup removes its scheduled task.

## [1.0.0] - 2026-12-09

### Security
- `UploadHandler` writes a deny-all `.htaccess` into a storage directory it creates, and the demo and example storage folders ship one, so Apache cannot list or serve saved scans. Docs explain keeping storage outside the web root.
- The agent caps pending pairing requests at 5 across all origins (3 per origin), so sites cannot flood the user with pairing notifications.
- Malformed percent-encoding in `X-Filename` / `X-Import-Password` is a 400 `INVALID_HEADER`, not a 500.
- `Csrf::verify()` accepts any input type, so `_token[]=x` is a mismatch rather than a TypeError; the docs and demo answer CSRF failures with 403 (Apache turns 419 into 500).

### Changed
- Output file names: Windows reserved names (`CON`, `nul`, `COM1`…), blank names and names ending in a dot or space are rejected up front, and the message names the characters to remove. Agent and PHP share the rules (`spec/fixtures/filename-cases.json`).
- `IMPORT_FAILED` and `SAVE_FAILED` carry plain messages ("The file could not be opened…", "…Try a different file name."); the UI prefixes import errors with the file name.
- The UI runs one save action (Download, attach, upload) at a time, and asks before uploading an unchanged document again.

### Added
- **PHP SDK:**
  - `Scanner::connect()` with local and agent transports.
  - Operations: `devices`, `scan`, `import`, `merge`, `convert`, `split`, `installComponent`, `capabilities`.
  - `Document` with placeholder-aware `save()`, and the `ScanOptions` builder.
  - Progress, completion and failure listeners, cancellation and timeouts.
  - Upload handler and CSRF helper.
- **Laravel:** service provider, `Scanner` facade, config, events, upload route and `@scanbridge` Blade directive.
- **Agent:**
  - Loopback HTTP API, pairing with on-screen codes, origin-bound tokens, option policy.
  - Job queue with SSE progress and editing sessions.
  - CLI: `start`, `doctor`, `token`, `origins`.
  - Service files for Windows, macOS and Linux, and single-file executables.
- **Browser SDK** and the `<scanbridge-scanner>` web component, with pairing, settings, progress, thumbnails, preview, rotate, reorder, delete, append, import, download and upload.
- **Spec:** `spec/naps2-options.json` covers every NAPS2.Console 8 option, and shared fixtures keep the PHP and Node implementations identical.
- **Page editor** in the browser UI: crop, straighten (manual deskew), rotate, flip, brightness, contrast, gamma, grayscale, black & white, undo. Agent endpoints `PUT`/`DELETE /v1/sessions/:id/pages/:page/image` keep the original DPI so PDF page sizes stay correct.
- **Upload-button integration:** `Widget::dialog()` and `@scanbridgeDialog` open the scanner in a dialog. The `target-input` attribute puts the finished multi-page PDF into your form's file input. New element methods `getFiles()`, `attach()`, `upload()` and `reset()`, and the `scanbridge:attached` event.
- Documentation, examples, demo, tests, CI and release workflows, and Docker setup.
