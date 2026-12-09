# Contributing

Thanks for helping! Bug reports, platform test results (especially macOS and Linux with real scanners), docs and code are all welcome.

## Development setup

Requirements: PHP 8.2+ for the dev tools (the library itself supports 8.1), Composer, Node.js 20+. NAPS2 is optional.

```bash
composer install
composer test                      # PHP unit + integration + Laravel (NAPS2 is simulated)
composer analyse                   # PHPStan
(cd agent && npm test)             # agent
(cd js && npm test)                # browser SDK
php tools/generate-options-doc.php --check
```

Tests that use real NAPS2 and real hardware are opt-in:

```bash
SCANBRIDGE_TEST_NAPS2=1 SCANBRIDGE_TEST_DEVICE="CanoScan" SCANBRIDGE_TEST_DRIVER=wia vendor/bin/phpunit --filter RealNaps2Test
```

Or run everything on Linux in Docker: `docker compose run --rm test`.

## Rules of the road

- **NAPS2 options are defined once**, in `spec/naps2-options.json`. When you add or change an option:
  1. Update the spec.
  2. Add cases to `spec/fixtures/argv-cases.json`.
  3. Regenerate `docs/options.md`.
  PHP and Node must both pass the shared fixtures.
- **Never introduce a shell.** Processes are started with argument arrays only.
- **No hardcoded paths** or OS assumptions; use `Platform`/`ExecutableLocator` or the agent's `config.js`.
- **Don't claim support you haven't tested.** Update the platform matrix in the README only with real results, and say what hardware and OS you used.
- Code style: PSR-12 for PHP, `strict_types` everywhere. Plain modern JavaScript, no build step for the browser SDK, no runtime dependencies for the agent.
- Add tests for behaviour changes and an entry under *Unreleased* in `CHANGELOG.md`.

## Pull requests

Keep PRs focused. Describe what you changed, how you tested it (OS, NAPS2 version, scanner), and any security impact.
CI must pass on Windows, macOS and Linux.

## Releasing (maintainers)

1. Update `CHANGELOG.md`, `Scanner::VERSION`, `agent/package.json`, `js/package.json` and `js/src/scanbridge.js` `VERSION`.
2. Tag `vX.Y.Z` and push the tag. The release workflow builds the agent binaries and creates the GitHub release; Packagist updates from the tag.
