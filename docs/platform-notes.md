# Platform notes and limitations

Findings from NAPS2.Console 8.6.1 and the official CLI documentation that shaped the SDK.

## NAPS2 behaviour the SDK accounts for

| Behaviour | Consequence in ScanBridge |
|---|---|
| Argument errors and "driver not supported on this platform" exit with **code 0**; runtime errors exit with 1. | Errors are detected from known messages (spec `messages`) as well as the exit code. |
| A value starting with `-` after a space-separated option is parsed as a new option (`--pdftitle -v` turns on verbose mode). | Every valued option is passed as `--option=value`. |
| Multi-page image output is written as `name.1.png`, `name.2.png`, …; `--split` writes `name.1.pdf`, … | The SDK writes into an empty private directory and returns every file, in natural order. |
| Without `-f`, existing output files are kept and an error is printed. | Output paths are always fresh and `--force` is always set. |
| Importing an encrypted PDF without `--importpassword` imports **zero pages** (`No scanned pages to export`). | The browser UI asks for a password when a PDF import produces no pages. |
| Without `--noprofile` or `--profile`, NAPS2 uses whatever profile the GUI used last. | The SDK adds `--noprofile` unless you pass `profile` or `autosave`, so results are repeatable. |
| `--waitscan` and `--wait` block on stdin; `--progress` opens a window. | Blocked over the agent; stdin is always closed, so they cannot hang. |
| `--listdevices` prints names only (no IDs). | `Device` has `name` and `driver`; `--device` matches names partially. |
| Network discovery for eSCL can take tens of seconds. | The UI lists devices as each driver answers; the agent caps listing at 60 s. |
| Output to `.gif` or `.webp` fails ("An error occurred when trying to save the file"). | Not offered as output formats; GIF is accepted for import. |

## Drivers per OS

| OS | Drivers | Notes |
|---|---|---|
| Windows | `wia` (default), `twain`, `escl` | Run the agent in the user session (scheduled task), not as a service. |
| macOS | `apple` (default), `sane`, `escl` | SANE requires a separate SANE install. |
| Linux | `sane` (default), `escl` | The user needs scanner permissions (`scanner`/`lp` group). |

## Feeder and duplex

`--source feeder` or `duplex` on a flatbed-only device fails with `SOURCE_UNSUPPORTED`. Some devices
expose the feeder only through one driver (for example TWAIN but not WIA). Duplex in NAPS2 depends on driver support.
For scanners without hardware duplex, scan the fronts, then the backs, and use `order: 'interleave'`
(or `altInterleave` when the backs come out in reverse).

## Email

`--email` hands the file to the user's default mail client (MAPI, Thunderbird, Apple Mail, or the
NAPS2 configuration). It needs a desktop session. `--autosend`/`--silentsend` may still prompt
(Outlook always may). Over the agent it is disabled unless `features.email` is `true`.

## Long command lines

Exports of many pages pass all page paths in one `--import` argument. Windows limits a command line
to 32,767 characters; the agent keeps paths short and limits sessions to `maxPagesPerSession` (500 by default).
