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
sudo mv scanbridge-agent-macos-arm64 /usr/local/bin/scanbridge-agent
xattr -d com.apple.quarantine /usr/local/bin/scanbridge-agent   # binaries are ad-hoc signed, not notarized
scanbridge-agent doctor
scanbridge-agent start
```

**Start at login** with the provided LaunchAgent:

```bash
cp agent/service/com.scanbridge.agent.plist ~/Library/LaunchAgents/
launchctl load -w ~/Library/LaunchAgents/com.scanbridge.agent.plist
```

Pairing codes appear as notifications and in `/tmp/scanbridge-agent.log`.
Configuration: `~/Library/Application Support/ScanBridge/agent.json`.

With Node.js: `npm install -g @scanbridge/agent`.

## 3. PHP

`brew install php composer`, then `composer require scanbridge/scanbridge`.
