# Troubleshooting the ScanBridge agent

Start on the computer connected to the scanner. These checks apply to the local agent, not the web application's upload server.

## Agent not detected

**What you see:** The browser cannot find the agent.

**Why:** The agent may not be running, the configured port may differ from the default, or browser/network security software may block loopback requests.

**Fix:** Open http://127.0.0.1:17821/v1/status in the browser. A JSON response confirms the agent is reachable. Run `scanbridge-agent status` and check the configured port (see [agent configuration](agent.md#configuration)). Start the installed agent if stopped. If the status URL works but the application does not, check its configured agent URL, browser console and local-network permissions. Ask IT to review any firewall or extension block; do not disable security software or expose the agent to the network. On Windows, run commands using the downloaded executable in a terminal.

## Windows SmartScreen

**What you see:** "Windows protected your PC" on first launch.

**Why:** The Windows executable is not yet code-signed.

**Fix:** Obtain the executable from the [official releases](https://github.com/tahir242/scanbridge/releases). Verify the source and follow your organization's policy. If you trust the download and policy permits, the [Windows guide](installation-windows.md) describes More info → Run anyway. Do not bypass a managed security policy.

## ORIGIN_NOT_ALLOWED / ORIGIN_REQUIRED

**What you see:** Pairing returns HTTP 403 or 400.

**Why:** The browser origin is invalid or excluded by the configured allowlist, or the pairing request lacks an Origin header.

**Fix:** Use the scanner from the intended web page. Check `scanbridge-agent origins list`. If an allowlist is configured, an authorized administrator can add the exact trusted origin (scheme, host and port if non-default), for example `scanbridge-agent origins add https://app.example.com`. Ensure the running agent uses the updated configuration. Do not spoof Origin or remove restrictions to make pairing work. Server/CLI clients should use `scanbridge-agent token create --name my-app` rather than browser pairing. See [security](security.md).

## UNAUTHORIZED

**What you see:** A protected agent request returns HTTP 401.

**Why:** A valid token for this client/origin is missing or no longer accepted.

**Fix:** Pair again from the trusted website using the new code shown on the local computer. Browser tokens are origin-bound; server tokens are not valid for browser requests. For server integrations, check the configured bearer token and replace it securely if revoked. Never publish tokens or pairing codes.

## PAYLOAD_TOO_LARGE

**What you see:** The agent returns HTTP 413.

**Why:** The request exceeds the configured body limit. The documented defaults are 100 MiB for file uploads and 1 MiB for JSON.

**Fix:** Reduce the file or JSON request size, or import smaller batches where supported. If necessary, an administrator can review `limits.maxUploadBytes` or `limits.maxJsonBytes` in the [agent configuration](agent.md#configuration). Keep limits bounded. If the error comes from your application's upload endpoint instead, review that server's separate limits.

## No scanners listed

**What you see:** The scanner list is empty.

**Why:** NAPS2 may be missing, the scanner may be disconnected, or its driver or user permissions may be incorrect.

**Fix:** Run `scanbridge-agent doctor` to check NAPS2 and enumerate drivers. Install NAPS2 if missing. Try WIA or TWAIN on Windows, Apple on macOS, or SANE on Linux, as appropriate for the device. On Linux, check `scanimage -L` and user permissions. See the [Windows](installation-windows.md), [macOS](installation-macos.md) and [Linux](installation-linux.md) guides. Network discovery can take tens of seconds.

## OCR_LANGUAGE_MISSING

**What you see:** OCR fails for the selected language.

**Why:** The corresponding NAPS2 OCR component is missing.

**Fix:** Install the required language in NAPS2. For English on Windows, the documented PowerShell example is:

```powershell
& "C:\Program Files\NAPS2\NAPS2.Console.exe" --install ocr-eng
```

Retry with the installed language. The agent's component-install endpoint is disabled by default; local installation avoids changing that policy.

## Still stuck?

Include the agent version, operating system, browser, error code and reproduction steps in a support report. See [agent logs](agent.md#logs). Remove credentials, pairing codes and private document information before sharing diagnostics.
