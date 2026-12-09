'use strict';

const { execFile } = require('node:child_process');

/**
 * Best-effort desktop notification so the pairing code is visible when the agent
 * runs in the background (no console). Text is restricted to a safe character set
 * before it reaches any command; no shell is used.
 */
function safe(text) {
  return String(text).replace(/[^A-Za-z0-9 .:/\-()[\]]/g, '').slice(0, 200);
}

function notify(title, body, platform = process.platform) {
  const t = safe(title);
  const b = safe(body);
  const done = () => {};
  try {
    if (platform === 'darwin') {
      execFile('osascript', ['-e', `display notification "${b}" with title "${t}"`], { timeout: 5000 }, done);
    } else if (platform === 'win32') {
      const script =
        'Add-Type -AssemblyName System.Windows.Forms;' +
        '$n=New-Object System.Windows.Forms.NotifyIcon;$n.Icon=[System.Drawing.SystemIcons]::Information;$n.Visible=$true;' +
        `$n.ShowBalloonTip(30000,'${t}','${b}',[System.Windows.Forms.ToolTipIcon]::Info);Start-Sleep -Seconds 30;$n.Dispose()`;
      execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script], { timeout: 40000, windowsHide: true }, done);
    } else {
      execFile('notify-send', ['--urgency=critical', t, b], { timeout: 5000 }, done);
    }
  } catch {
    /* notifications are optional */
  }
}

module.exports = { notify, safe };
