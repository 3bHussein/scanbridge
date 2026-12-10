<!-- markdownlint-disable MD013 -->
# Installing on macOS

macOS 12 or newer, Apple Silicon or Intel. NAPS2 offers the **Apple** (ImageCaptureCore), **SANE** and **eSCL** drivers on macOS.

> Status: implemented and covered by CI on macOS with the NAPS2 simulator. It has not been verified with a physical scanner on macOS yet. Please report your results.

## 1. NAPS2

Install NAPS2 from <https://www.naps2.com/download> into `/Applications`. The console is the app binary
with the `console` sub-command, which ScanBridge uses automatically:

```bash
/Applications/NAPS2.app/Contents/MacOS/NAPS2 console --listdevices --driver apple
```

The first scan may trigger a macOS permission prompt for the scanner. Run one scan from the NAPS2 app
or from the command above to accept it.

OCR languages: `/Applications/NAPS2.app/Contents/MacOS/NAPS2 console --install ocr-eng`.

## 2. ScanBridge agent

Download `scanbridge-agent-macos-arm64` (Apple Silicon) or `scanbridge-agent-macos-x64` (Intel) from the releases page:

```bash
chmod +x scanbridge-agent-macos-arm64
xattr -d com.apple.quarantine scanbridge-agent-macos-arm64   # binaries are ad-hoc signed, not notarized
./scanbridge-agent-macos-arm64 install
```

`install` (also what happens when the file is opened without arguments) needs no `sudo`. It copies the
agent to `~/Library/Application Support/ScanBridge/scanbridge-agent`, registers a LaunchAgent
(`~/Library/LaunchAgents/com.scanbridge.agent.plist`) so it runs in your session at every login,
and starts it. Running a newer file the same way upgrades it.
`./scanbridge-agent-macos-arm64 install --quiet --origins https://app.example.com` is the silent IT
variant; a `scanbridge-agent.json` next to the file is merged into the settings (see the
[Windows guide](installation-windows.md#deploying-to-many-computers-it)).

> The macOS installer is implemented and covered by automated tests, but has **not yet been verified on
> a real Mac**. Reports are welcome.

Pairing codes appear as notifications and in `~/Library/Logs/ScanBridge/agent.log`.
Configuration: `~/Library/Application Support/ScanBridge/agent.json`.

`./scanbridge-agent-macos-arm64 status` shows whether it is running; `uninstall` removes it
(`--purge` also deletes the settings).

With Node.js: `npm install -g @scanbridge/agent`.

## 3. PHP

`brew install php composer`, then `composer require scanbridge/scanbridge`.
