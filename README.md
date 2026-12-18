# idun-pds

Open-source deployment and operational tooling for independently hosted [AT Protocol Personal Data Servers](https://github.com/bluesky-social/pds).

Developed by **Workshop Europa** for [Idun](https://idun.org), and reusable by other organisations with their own domains, infrastructure and credentials. Operating a server requires **no Idun account, Idun authentication or connection to the hosted idun.org service**. Risved and Hetzner are optional deployment choices.

This project runs the official upstream PDS image unchanged. It contains no PDS fork, vendored upstream implementation, social application, relay or AppView. Original project code and configuration are **AGPL-3.0-only**; the PDS and other dependencies retain their own licences.

> This is an early deployment toolkit. Local container recovery tests pass, but production operation and live federation must be verified by each operator. Review the [security audit](docs/security-audit.md) and [scoped Zod mitigation](docs/zod-advisory.md) before deploying.

## Architecture and principles

```text
Compatible AT Protocol clients
           │ HTTPS / OAuth / WebSocket sync
Existing reverse proxy and TLS
           │ private HTTP
Official PDS container (one writer)
           └─ persistent /pds volume
              ├─ upstream SQLite account/sequencer/cache databases
              ├─ per-account repositories and signing keys
              └─ disk blobs

Public network: existing PLC directory, relay, AppView and report service
Recovery: encrypted complete-state backups to operator-controlled storage
```

The PDS hostname and handle namespaces are independent. One PDS can serve `alice.example.org` and `alice.example.net`, each with a separate DID and repository. Credentials, keys and private data stay under the operator's control. Public social records are replicated across the network; portable DIDs must remain independent of any optional identity provider. No PostgreSQL or mandatory external Idun service is required.

## Prerequisites

- Bun **1.4+** for dependencies, scripts and tests.
- Docker Engine with Compose **2.30+**, including raw environment-file support.
- An existing HTTPS reverse proxy such as Caddy, a public hostname and DNS control.
- `tar`, [age and age-keygen](https://github.com/FiloSottile/age#installation), protected backup storage, an off-host recovery identity, and separate custody for the pinned backup-signing public key and freshness records.
- SMTP and a monitored operator contact before onboarding users.
- Node **24+** for the official Node OAuth SDK example and identity checks. Bun still installs packages and runs all package commands; the SDK executes under Node because its protected HTTP transport does not initialize on the tested Bun runtime.

## Quick start

```sh
git clone https://github.com/idun-org/idun-pds.git
cd idun-pds
bun install --frozen-lockfile
cp .env.example .env
chmod 600 .env
./scripts/generate-secrets.sh
```

Edit `.env`: replace all `example.org`/`example.net` hostnames and the operator address with domains and contacts you control. Set `PDS_HOSTNAME` without a scheme, port or path; give every `PDS_SERVICE_HANDLE_DOMAINS` entry a leading dot. Values use literal, unquoted `KEY=value` syntax and are never executed as shell code. Generated `.env.secrets` has mode `0600`; add SMTP credentials there. Never regenerate keys for an existing installation.

```sh
docker compose config -q
docker compose pull
docker compose up -d
curl --fail http://127.0.0.1:2583/xrpc/_health
```

This starts the PDS only on loopback. Complete proxy/TLS, DNS, trusted proxy, SMTP, monitoring and backup setup in the [deployment guide](docs/deployment.md) before onboarding. Do not expose port 2583 publicly or run the upstream VPS installer on a shared server. Invite-only registration, upstream rate limits and persistent storage remain enabled.

For an isolated local smoke test, add `compose.local.yaml` and use a separate volume. It uses `.test` handles and disables relay crawling; do not create real public PLC identities from it. The automated container test manages isolated configuration and cleanup for you.

## Deployment and configuration

| Task | Guide |
| --- | --- |
| Conventional Compose, Caddy and optional Risved | [Deployment](docs/deployment.md) |
| DNS TXT, HTTPS handles and multiple namespaces | [Domains](docs/domains.md) |
| Invites, account creation, inventory and moderation | [Account management](docs/account-management.md) |
| Bluesky, relay streams and external network acceptance | [Federation](docs/federation.md) |
| Encrypted consistent snapshots and recovery drills | [Backup and restore](docs/backup-restore.md) |
| Controlled image updates and rollback | [Updating](docs/updating.md) |
| Verified upstream image and environment options | [Upstream record](docs/upstream.md) |

The image is pinned to `ghcr.io/bluesky-social/pds:0.4.600@sha256:56a265473c54e76aa69902f73a6ec6eb44d90b49a40526a725bcf69ec3e22f93` (bundled PDS **0.6.0**). Keep the volume name and generated credentials stable across redeployments.

[.env.example](.env.example) contains placeholder configuration. [examples/idun.env.example](examples/idun.env.example) shows Idun's non-secret domain choices as an optional example, not production configuration. The Swedish namespace is omitted pending exact ASCII/IDNA and ownership confirmation. No infrastructure access credentials, user data or operational secrets belong in Git.

## Administration and integration example

```sh
./scripts/health-check.sh
./scripts/disk-check.sh
./scripts/create-invite.sh
./scripts/create-account.sh alice.example.org
bun run admin list-accounts
bun run verify:identity alice.example.org alice.example.net

# Public profile/feed reads without authentication:
bun run example alice.example.org
# An explicit public write after browser-based AT Protocol OAuth:
bun run example alice.example.org --post "Public interoperability test"
```

Replace these handles with accounts you control. Admin tools accept loopback HTTP only, locally or through SSH. Passwords and invites are entered privately; account-creation session tokens are discarded. The OAuth example resolves the handle/DID/PDS, reads public profiles and feeds, authenticates with the official SDK, creates a standard `app.bsky.feed.post` record and verifies its URI/CID through the public AppView. It requests only post creation permission and keeps credentials in memory. Publication requires `--post`; indexing timeouts never trigger automatic republication.

## Development and security checks

```sh
bun run check
bun run test
bun run test:container
bun run audit:dependencies
bun run licenses
```

The container suite exercises the real pinned image, closed registration, admin authentication, persistence, signed encrypted cold backup, authenticated restore into an empty volume, forgery/replay/wrong-key/nonempty-target rejection, failure recovery and booting the restored service. It creates no real social accounts or public PLC writes. A local pass does not establish live federation.

CI runs these checks and redacted Gitleaks scans of the working tree and complete Git history. Dependabot checks Bun, GitHub Actions and Compose dependencies. The raw audit still reports an upstream Zod advisory. The examples enforce response resource bounds, and the dependency policy accepts only this graph-pinned, expiring mitigation after security tests pass. See [the assessment](docs/zod-advisory.md); a policy pass is not a clean raw audit. Use `bun run audit:raw` for the unfiltered result.

Report vulnerabilities according to [SECURITY.md](SECURITY.md). Read [CONTRIBUTING.md](CONTRIBUTING.md) and [CHANGELOG.md](CHANGELOG.md) for contributions and changes. Never put credentials, account exports, databases, blobs, backups or sensitive logs into issues, pull requests or fixtures.

## Optional future modules

Self-service provisioning, external account connection, multiple account management, private verified identity associations, migration tooling and integrations with Idun or independent identity providers remain optional future work. They must use supported APIs, preserve independent PDS operation and never expose its database to another application. See [integration boundaries](docs/idun-integration.md). No identity-provider coupling is implemented here.

## Licensing

All original code, tooling, examples, documentation and configuration are **GNU Affero General Public License v3.0 only (`AGPL-3.0-only`)**, unless an individual file explicitly states otherwise. The complete licence is in [LICENSE](LICENSE), with SPDX notices on original source/configuration files and package metadata. Contributions use the same licence and retain their authors' copyright notices.

The official PDS and its Docker image are **not relicensed**. Upstream's MIT-or-Apache-2.0 licensing and copyright notices are preserved separately in [LICENSES/upstream-pds](LICENSES/upstream-pds). SDKs, tools and transitive dependencies also retain their own licences; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Running an independent service does not create an Idun dependency or transfer ownership of user data.
