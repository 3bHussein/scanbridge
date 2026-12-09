# Security model

## Threats considered

1. **A malicious website** in the user's browser tries to use the local agent: scan silently, read files, run commands.
2. **DNS rebinding:** a hostile domain that resolves to 127.0.0.1.
3. **Malicious input:** options that inject arguments, paths that escape directories, hostile upload files.
4. **Your server** accepting uploads from the browser.
5. **Other local users and processes** on the same computer.

## Controls

| Area | Control |
|---|---|
| Network | The agent binds to `127.0.0.1` only (refuses other hosts unless explicitly overridden). The `Host` header must be `127.0.0.1`, `localhost` or `[::1]` with the agent's port, which defeats DNS rebinding. |
| Pairing | A browser must pair: the agent shows a 6-digit code on the user's screen (console and notification). The code is stored hashed, expires after 120 s, allows 5 attempts. At most 3 requests per origin and 5 in total can be pending at once, so sites cannot flood the user with pairing notifications. An `allowedOrigins` list can restrict pairing further. |
| Tokens | Random 256-bit `sbt_…` tokens are stored only as SHA-256 hashes and bound to the origin that paired. They are listed and revoked with `scanbridge-agent token list/revoke`, or by the site (`DELETE /v1/pair`). Server tokens are rejected when an `Origin` header is present. |
| CORS | `Access-Control-Allow-Origin` is echoed only for valid origins. `Access-Control-Allow-Private-Network` answers Chrome's Private Network Access preflight. Credentials (cookies) are never used. |
| Commands | No shell, ever. NAPS2 runs from an argv array. Values are passed as `--option=value`, so a value cannot become a flag. Every option is validated against the spec; unknown options are rejected. Control characters are refused. |
| File system | Clients never send paths. Imports refer to uploaded IDs; outputs go to private temp directories (0700) created by the agent. Options that read or write arbitrary paths, block, or open windows are denied (see the agent option policy). Profiles, email and component installs are off by default. |
| Uploads | Size limits; type detected from magic bytes; sanitized file names; random stored names (PHP); `X-Content-Type-Options: nosniff`. |
| Your PHP server | `Csrf` helper and Laravel's CSRF middleware; `UploadHandler` with an allow-list of types and a size limit; files stored with random names. See "Where to store scans" below. |
| Resources | Per-client limits on jobs, sessions and pages; time limits; TTL cleanup; one scan at a time. |
| Information | Errors never include temp paths, tokens or stack traces. Logs are JSON with secrets redacted. `Cache-Control: no-store` and a restrictive CSP on agent responses. |

## Where to store scans

Scans are often private documents (IDs, invoices, contracts). Anything in a folder the web server
serves can be opened by anyone who guesses or lists the URL, so:

- **Keep the storage directory outside the web root** (for example `/var/app/storage/scans`, or Laravel's
  `storage/app`, never `public/`). Serve files through a PHP script that checks who is asking, like
  `demo/file.php` (which also rejects `..`, hidden files and non-string input).
- When `UploadHandler` has to create the directory itself, it also writes a deny-all `.htaccess` into it.
  This protects the folder on **Apache** only; nginx, IIS and `php -S` ignore it. The demo and examples
  keep their storage next to the code for convenience and ship the same `.htaccess`.
- Answer a failed CSRF check with **403**. Apache does not know 419 (Laravel's code) and sends 500 instead.

## Limitations

- The agent uses plain HTTP on loopback. Traffic does not leave the computer, but local processes running as
  the same user can talk to it, as with any local service. A token is still required.
- Pairing relies on the user only entering a code for a site they trust. The prompt says so.
- Desktop notifications rely on the OS notification system; when they are unavailable, the code is only in the agent's console or log.
- NAPS2 itself is trusted. Keep it up to date.

Report vulnerabilities as described in [SECURITY.md](../SECURITY.md).
