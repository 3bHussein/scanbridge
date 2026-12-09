# Security policy

## Supported versions

| Version | Supported |
|---|---|
| 1.x | ✅ |

## Reporting a vulnerability

**Please do not open a public issue.** Report vulnerabilities privately through GitHub:
**Security → Report a vulnerability** on the repository (GitHub private vulnerability reporting).

Include the affected component (PHP SDK, Laravel, agent, browser SDK), the version, the OS, steps to reproduce and the impact.
We aim to acknowledge reports within 3 working days and to publish a fix and advisory within 30 days for confirmed issues.

Areas of particular interest:
- Ways for a website to use the agent without pairing.
- Origin or Host check bypasses.
- Argument injection into NAPS2.
- Path traversal.
- Reading files outside the agent's temp directories.
- Upload handling.

See [docs/security.md](docs/security.md) for the security model.
