# Security Policy

We take the security of this project and its users seriously. Thank you for
helping keep the project and its community safe.

## Supported Versions

Security fixes are applied to the latest released version. We recommend
always running the most recent release.

| Version | Supported |
| ------- | --------- |
| Latest release | ✅ |
| Older releases | ❌ |

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub
issues, discussions, or pull requests.**

Instead, report them privately using:

- **GitHub Private Vulnerability Reporting** — open the repository's
  **Security** tab and click **"Report a vulnerability"**. This is the
  preferred channel.

Please include as much of the following as you can:

- A description of the vulnerability and its potential impact
- Steps to reproduce, or a proof-of-concept
- Affected version(s), platform, and configuration
- Any suggested remediation

## What to Expect

- We will acknowledge your report within **5 business days**.
- We will provide an assessment and an expected remediation timeline after
  triage.
- We will keep you informed of progress toward a fix.
- We will credit you in the release notes when the fix ships, unless you
  prefer to remain anonymous.

## Coordinated Disclosure

We ask that you give us a reasonable opportunity to resolve the issue
before any public disclosure. We are committed to working with you to
understand and address the issue promptly.

## Scope

In scope: the desktop application in this repository, including the Rust
backend (`src-tauri/`), the LAN customer portal it serves, backup/restore,
credential storage, the AI tool layer, and the signed-update path.

The optional hosted companion (accounts, managed AI, cloud customer portal)
is a separate proprietary component that is not operated for the community
release and is not part of this repository; see
[docs/HOSTED-BOUNDARY.md](docs/HOSTED-BOUNDARY.md). If you find a problem in
how the desktop app talks to it, report it through the same private channel.

Vulnerabilities in third-party dependencies should be reported upstream; tell
us too if Aimbroidery is affected in a way that needs its own fix.
