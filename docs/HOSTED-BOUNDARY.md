# Hosted Companion Boundary

Aimbroidery is a complete Apache-2.0 desktop application. Everything local and self-managed (SQLite, LAN PostgreSQL, the LAN customer portal, bring-your-own AI keys or Ollama, bring-your-own S3 backups) works with no account, no license key, and no invoice, seat, workstation, or feature-tier limits.

A separate, optional hosted companion (managed AI without your own key, an internet-facing customer portal, QuickBooks Online sync, and hosted accounts) is designed by Huginn Industries but **not operated** for the community release. Its backend lives in a separate proprietary repository and is not part of this source tree. Its design documents are maintained with that service.

## How the desktop app keeps hosted features off

- **Build-time flag.** `src/lib/featureFlags.ts` exports `HOSTED_SERVICES_ENABLED`, which is `true` only when the app is built with `VITE_ENABLE_HOSTED_SERVICES=true`. Community builds leave it unset, so hosted surfaces are hidden.
- **Fail closed.** `src/lib/serviceAvailability.ts` reports every hosted service as unavailable unless its endpoint and authentication state are both present.
- **No production fallback.** No hosted API, account portal, customer portal, support, documentation, download, or pricing URL is hard-coded.
- **HTTPS only.** Remote service URLs must use HTTPS. Loopback HTTP is allowed only for local development. Explicit private-network HTTPS endpoints are allowed because the desktop owner configures them.
- **Retired hosts rejected.** Retired `bobbinboss.com` hosts are rejected even if an old installation saved one.
- **A cached token is not enough.** A cached JWT without a valid configured API endpoint does not activate hosted services.
- **Local features stay independent.** The LAN customer portal and all local features keep working whether or not a hosted service is configured.

## What the hosted client code reveals

The hidden client code is part of this repository, so the requests it would make are public. That covers:

- the paths it calls: `/license/activate`, `/license/validate`, `/license/deactivate`, `/ai/usage`, `/cp/sync/*`, and the account portal's credit page;
- the `X-BB-*` request headers;
- the request and response shapes in `shared/types/index.ts`.

The hosted companion treats these as a public API that clients ship with. It must not rely on them being secret, and it authenticates every request. Server internals such as storage, admin tooling, billing and deployment are not described here.

## Desktop settings used by the hosted client

| Setting | Purpose |
|---|---|
| `cloud_auth_endpoint` | Hosted API base URL |
| `account_portal_url` | Account and billing portal base URL |
| `customer_portal_url` | Customer-facing hosted portal base URL |
| `ai_provider = hosted` | Hosted AI provider selection |
| `ai_hosted_endpoint` | Optional hosted AI endpoint override |
| `ai_hosted_quality` | Hosted AI quality preference |

All of them are empty by default. See [`BRAND-NAME-REFERENCES.md`](BRAND-NAME-REFERENCES.md) for naming and compatibility decisions.
