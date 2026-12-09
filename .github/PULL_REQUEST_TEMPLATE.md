## What and why

## How it was tested

- [ ] `composer test`, `composer analyse`
- [ ] `npm test` in `agent/` and `js/`
- [ ] Real NAPS2 / scanner (OS, NAPS2 version, scanner, driver):

## Checklist

- [ ] NAPS2 option changes go through `spec/naps2-options.json` and the shared fixtures, and `docs/options.md` is regenerated
- [ ] No shell execution, no hardcoded paths
- [ ] Docs and `CHANGELOG.md` (*Unreleased*) updated
- [ ] Security impact considered (agent API, uploads, paths)
