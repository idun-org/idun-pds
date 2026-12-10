# Idun AT Protocol PDS — v0.1

Deployment and integration tooling for the unmodified [official Bluesky PDS](https://github.com/bluesky-social/pds), with canonical service URL **https://pds.idun.org**. This is a separate service and repository from the Idun website. It has no Idun authentication dependency and no access to government identity systems.

The image is pinned to `ghcr.io/bluesky-social/pds:0.4.600@sha256:56a265473c54e76aa69902f73a6ec6eb44d90b49a40526a725bcf69ec3e22f93` (bundled `@atproto/pds` **0.6.0**). The service uses upstream SQLite account/sequencer/cache databases, per-account actor repositories and keys, and disk blobs in one persistent `/pds` volume. No PostgreSQL or upstream source fork is included.

**Deployment status:** configuration prepared; production deployment, branded accounts and live federation are pending. See [acceptance evidence and blockers](docs/acceptance.md). Local tests do not establish live federation.

## Setup and local checks

Requires Bun, Docker Engine with Compose **2.30+** (`env_file.format: raw`), `tar`, and [age/age-keygen](https://github.com/FiloSottile/age#installation). The official Node OAuth SDK additionally requires **Node 24**; its protected HTTP transport does not initialize on the tested Bun runtime. Bun installs dependencies and runs every package command. Only SDK examples/identity checks execute under Node via those commands.

```sh
bun install --frozen-lockfile
bun run check
bun run test
bun run test:container
```

The container test creates disposable configuration, credentials, Docker volumes and a PDS; tests closed registration and encrypted backup/restore; then removes its resources. It uses no real accounts or public PLC writes. It needs `age` and `age-keygen` on `PATH`.

For a manual local PDS smoke test:

```sh
cp .env.example .env
chmod 600 .env
./scripts/generate-secrets.sh
PDS_VOLUME_NAME=idun-pds-local docker compose -f compose.yaml -f compose.local.yaml up -d
curl --fail http://127.0.0.1:2583/xrpc/_health
```

This separate container is a PDS test service, not the existing Idun web development server. The local override disables relay crawling and uses `.test` handles. Do not create real accounts against the public PLC directory from this local configuration. Stop it with the same Compose files and volume variable. Keep its credentials and volume separate from production.

## Production and operations

1. Follow [Risved deployment](docs/deployment.md), including Caddy route isolation, proxy trust, SMTP and monitoring setup.
2. Set [DNS and handle resolution](docs/domains.md). Begin with individual TXT records; no wildcard DNS/TLS is required for this approach.
3. Use [account administration](docs/account-management.md). Invites are always required. Account passwords are entered privately in a terminal and are never saved by these tools.
4. Run [federation acceptance tests](docs/federation.md), recording real evidence before marking them passed.
5. Schedule and drill [encrypted backups and restores](docs/backup-restore.md).
6. Follow the [controlled update procedure](docs/updating.md). Never regenerate an existing installation's keys or run an unattended floating-image updater.

Configuration is described in [.env.example](.env.example). Copy it to `.env`; keep the generated `.env.secrets` at mode `0600`. Values use literal, unquoted `KEY=value` syntax, without shell expansion. These files are ignored by Git. Docker administrators can inspect container environments and volumes, so restrict Docker/host access. PDS security and storage settings are fixed in `compose.yaml`; changing a same-named `.env` value does not override them.

```sh
./scripts/health-check.sh
./scripts/disk-check.sh
./scripts/create-invite.sh
./scripts/create-account.sh alfred.idun.org
bun run admin list-accounts
bun run verify:identity alfred.idun.org alfred.vionio.com
```

Run admin tools on the host or with `PDS_ADMIN_URL=http://127.0.0.1:12583` through an SSH tunnel. Do not put credentials in command arguments or paste command output containing invites into public logs.

## Vionio example and future integration

```sh
# Public identity, profile and feed reads; no login or publishing.
bun run example alfred.vionio.com

# Explicit public write, after AT Protocol OAuth browser authorization.
bun run example alfred.vionio.com --post "Public Idun PDS interoperability test"
```

The [TypeScript example](examples/vionio.ts) resolves a handle to its DID, verifies its reverse alias, discovers its PDS, reads public profiles/feeds through the existing AppView, authenticates through the official OAuth SDK, writes a standard `app.bsky.feed.post` record, and polls the public AppView for that exact URI and CID. It requests only post creation permission and keeps OAuth credentials in memory. It does not collect the account's password. The loopback callback uses port `19876` and times out after five minutes. Publishing is disabled unless `--post` is supplied.

[Idun integration boundaries](docs/idun-integration.md) describe provisioning, external account connection, multiple DIDs, migration and private identity associations. This repository implements no social application, identity attestations, custom lexicons, billing, relay, AppView, indexer, feed generator, labeler, ActivityPub bridge or public signup.

## Privacy

AT Protocol repositories and posts are public and replicated. Never put CPR numbers, BankID data, AltID credentials/presentations, private Idun identifiers, private group content, private messages or non-public personal information in them. Keep verified identity links exclusively inside Idun's private systems. Deleting a record locally does not guarantee deletion from external copies.

Upstream sources and release verification are recorded in [docs/upstream.md](docs/upstream.md).
