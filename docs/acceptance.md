# Acceptance evidence and remaining steps

Status as of **2026-12-10**. Local implementation is separate from the existing Idun website. No production service or DNS record was changed by this work.

## Infrastructure

| Requirement | Status / evidence |
| --- | --- |
| Official image, pinned version and digest | Implemented; registry manifest, OCI revision and bundled PDS 0.6.0 inspected |
| Persistent SQLite/actor/blob state | Configured as a single `/pds` volume |
| Health and closed registration | Passed in the disposable pinned container: health, `describeServer`, and actual no-invite signup rejection |
| Administrative restriction | Tool loopback guard and unauthenticated API rejection passed locally; production Caddy 403 policy awaits deployment |
| Persistence on restart | Invite state survived a real container restart |
| Encrypted cold backup/restore | Passed end to end with the actual pinned image, age encryption, file checksums and a newly booted restored volume |
| HTTPS at pds.idun.org | Pending; public health probe failed during TLS negotiation on 2026-12-10 |
| Risved routing/TLS, proxy limits and trusted peer | Caddy configuration adaptation/validation passed in official Caddy; production routing, upload/stream behavior and proxy trust pending |
| Health/disk/backup scheduling and alert routing | systemd units/timers supplied; installation and alert-channel connection pending |
| SMTP recovery/abuse delivery | Pending operator credentials and delivery tests |

## Identity

Enabled namespaces: `.idun.org`, `.vionio.com`, `.indlaeg.dk`. The Swedish namespace is disabled until the exact owned ASCII/IDNA domain is confirmed.

No live accounts were created. The two independent PLC DIDs, per-account repositories, TXT/HTTPS records, reverse DID aliases and canonical PDS discovery therefore remain **pending**. The account helper, reservation checks and identity verifier are implemented. The SDK's protected transport initializes under Node 24; Bun's runtime is used for deployment/admin tooling and package management.

## Federation

All live tests are **unverified**: Bluesky sign-in to Idun PDS, client publication, external visibility, follow/reply interactions, relay stream delivery, and OAuth publication/retrieval through the example. Follow [federation.md](federation.md) and add public DIDs, URIs/CIDs, client version and dated observations here. Do not infer success from configuration or local health.

## Architecture

The upstream image/source is unmodified. No upstream source is vendored. No Idun OIDC, BankID/AltID, government identity data, custom social app, relay/AppView/indexer, labeler, billing or public signup was added. The Idun application's files and its pre-existing uncommitted changes were left untouched. Private Idun-to-DID ownership is an architecture boundary for future API integration, not implemented identity linking.

## External blockers and exact completion steps

1. Connect the Risved MCP or provide the existing supported host deployment path, select the Hetzner host and install the Compose deployment according to [deployment.md](deployment.md). The session exposed no Risved tools, so no production deployment or production log inspection was performed.
2. Register the scoped Caddy route in Risved without replacing unrelated routes. Confirm it persists across Risved reconciliation. Set the actual proxy peer trust, confirm upload limits, streaming/WebSockets, public admin denial and firewall isolation.
3. Configure `pds.idun.org` A/AAAA and allow existing TLS automation to issue its certificate. No wildcard DNS changes are required. Obtain SMTP credentials, monitored contact and age recipient/recovery custody; install timers, off-host copy and failure alerts.
4. Create two independent accounts interactively with the owner's email aliases/passwords, then publish their individual TXT records. Run both-direction resolution and DID/PDS checks. Confirm the Swedish domain before enabling it.
5. Complete the live federation runbook and a real-account isolated restore drill. Record results here before marking v0.1 accepted.

Requested service integrations were checked: Marcia MCP startup failed with `Unsupported protocol version` (server supports `2026-07-28`, client requested `2025-06-18`), so memory retrieval/deposit could not run. No Kontrollrum or Risved tools were exposed, and plugin discovery returned no matches for those service names. Reconnect them to record ongoing task status, deployment/log evidence and memory through the requested systems. No substitute memory/task service was used.

## Local verification result

Passed on 2026-12-10:

- `bun install --frozen-lockfile` and `bun run check`.
- `bun run test`: seven Bun guardrail/identity/archive tests and one Node OAuth SDK initialization test.
- `bun run test:container`: real pinned PDS startup; health/service domains; unauthenticated admin rejection; no-invite signup rejection; invite creation; restart persistence; complete age-encrypted cold backup; wrong-key rejection; checksum-verified restore; nonempty-volume refusal; encryption-failure cleanup and service restart; restored PDS startup with the original admin credential, invite state and blob fixture; disk check. Test resources were cleaned up.
- Caddy adaptation and validation of `deploy/Caddyfile.fragment` using the official `caddy:2-alpine` image (validation-only digest `sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0`). No live Caddy configuration was changed.
- `bun run example bsky.app`: independent public handle/DID/PDS discovery and public profile/author-feed retrieval. Observed DID `did:plc:z72i7hdynmk6r22z27h6tvur`, PDS `https://puffball.us-east.host.bsky.network`. This is a read of an existing external account, not Idun-hosted federation evidence.
- Shell wrapper syntax checks and repository whitespace checks.

Local recovery uses disposable credentials, an invite database entry and a blob byte fixture, not real public PLC identities. No account password, production key, invite code or OAuth token is recorded here. OAuth publication, real-account key/repository recovery, SMTP, proxy behavior and live network interactions still require production acceptance testing.
