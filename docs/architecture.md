# Architecture

```text
 Browser (any site)                       User's computer                         Your server
┌──────────────────────┐  HTTP 127.0.0.1  ┌───────────────────────┐   argv     ┌───────────────┐
│ <scanbridge-scanner> │ ───────────────▶ │ ScanBridge agent      │ ─────────▶ │ NAPS2.Console │──▶ scanner
│ scanbridge.js        │ ◀── SSE/files ── │ (Node, zero deps)     │            └───────────────┘
└─────────┬────────────┘                  └───────────────────────┘
          │ multipart upload (CSRF)
          ▼
┌──────────────────────┐   proc_open(argv)   ┌───────────────┐
│ PHP / Laravel app    │ ──────────────────▶ │ NAPS2.Console │  (server-side scanning / conversion)
│ ScanBridge\Scanner   │ ── HTTP + token ──▶ agent            (agent transport)
└──────────────────────┘
```

## One specification, two implementations

`spec/naps2-options.json` describes every NAPS2.Console option once:
- name and type
- range and allowed values
- exclusive groups, conflicts and requirements
- agent policy

It also holds drivers per OS, page sizes, formats, placeholders, error messages and progress patterns.

The PHP SDK (`src/Options`, `src/Naps2`) and the agent (`agent/src/options.js`, `output.js`) both read it.
`spec/fixtures/*.json` holds the cases that both test suites must pass: option normalization, argv generation, validation errors and real NAPS2 output parsing.
This keeps the two implementations identical.
`docs/options.md` is generated from the spec (`php tools/generate-options-doc.php`), and CI fails if it is stale.

## Pipeline

1. **Normalize.** Friendly keys and nested objects (`ocr`, `pdf`, `encryption`, `email`, `split`) become canonical NAPS2 option keys.
2. **Validate.** Types, ranges, enums, exclusivity, requirements and lengths are checked. Control characters are rejected.
3. **Policy.** Agent only: check each option against the client's permissions.
4. **Build argv.** Options go in spec order as `--long=value`. The output path is a fresh temp directory, and `--force`, `--verbose` and `--noprofile` are added.
5. **Run.** NAPS2 runs without a shell (`proc_open` with an array, or Node `spawn` with `shell: false`), with stdin closed and a timeout. Cancelling kills the process tree.
6. **Parse.** Progress lines become events. Error messages map to codes, regardless of the exit code. Paths are removed from messages.
7. **Collect.** Every file in the output directory is gathered in natural order (`x.2` before `x.10`), wrapped in `Document` or returned as job files.

## Transports (PHP)

- `LocalTransport`: NAPS2 on the same machine.
- `AgentTransport`: uploads inputs, creates a job, polls it, downloads the outputs. The result is the same `Document`.

## Agent internals

- `server.js`: routing, CORS and origin checks, Host check, auth, body limits, security headers, SSE.
- `auth.js`: pairing codes (hashed, TTL, limited attempts, per-origin rate limit) and tokens (stored as SHA-256 hashes).
- `engine.js`: uploads (type checked by magic bytes), jobs (serial scan queue, limited-concurrency convert queue), sessions (pages stored as images, rotation applied by NAPS2 on export), TTL sweeps.
- `naps2.js`: locating NAPS2 and running processes. `config.js`, `logger.js` (redacting) and `notify.js` (desktop notifications, no shell).

## Browser SDK

`ScanBridgeClient` stores its token in `localStorage` (one per agent URL) and reads progress over `fetch` streaming SSE, because `EventSource` cannot send headers.
`ScanSession` wraps the session API. The `<scanbridge-scanner>` web component is built from these two and keeps its styles isolated in a Shadow DOM.
