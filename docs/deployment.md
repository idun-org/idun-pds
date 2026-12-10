# Deployment through Risved on Hetzner

## Integration boundary

Use the existing host, firewall, Caddy and certificate management. Do not run `installer.sh`, add a second HTTP/TLS listener, replace Risved's full Caddy configuration, or provision PostgreSQL. This repository deploys the official image unchanged using Compose. It has one writer and one persistent Docker volume. Multiple replicas sharing SQLite state are unsupported here.

Read-only inspection of the local Risved source found:

- `src/lib/server/pipeline/docker.ts` starts application containers on network `risved`, publishes an assigned host port to container port `3000`, supports a persistent `/app/data` volume and rotates Docker logs.
- `src/lib/server/pipeline/index.ts` generates a Dockerfile for application builds. Do not send this repository through that automatic application build flow: it would not preserve the intended upstream-image deployment.
- `src/lib/server/caddy/routes.ts` generates host routes with native reverse proxies; containerized Caddy may dial `host.docker.internal`. Its route schema does not expose this repository's admin path restrictions or streaming settings.

These are source observations, not proof of the installed production version. No Risved MCP tools were exposed in this session. Use the existing host administration path for Compose and register the PDS route in the Risved control plane. If Risved cannot retain an operator-managed route, the smallest change is support for an externally managed service route with upstream, request-body limit, streaming and admin-path denial. Native pinned-image deployment support is optional follow-up work. Do not alter the Idun application to compensate.

## Host preparation

1. Select the existing Hetzner host and confirm sufficient memory, disk, inode capacity and encrypted scratch space. Install Bun, Docker/Compose 2.30+, tar and age from their official sources. Install Node 24 only if running the integration example there.
2. Check out this repository in `/opt/idun-pds`, restrict access to the deployment operator, run `bun install --frozen-lockfile`, copy `.env.example` to `.env`, set mode `0600`, and run `./scripts/generate-secrets.sh` once.
3. Set a monitored `PDS_CONTACT_EMAIL_ADDRESS`. Put both `PDS_EMAIL_SMTP_URL` and `PDS_EMAIL_FROM_ADDRESS` in `.env.secrets`. Set moderation email settings together if used. Test email delivery before user onboarding; email recovery, confirmation and some migration actions require it. SMTP credentials remain private.
4. Generate the age recovery key on a separate trusted machine: `age-keygen -o idun-pds-recovery.key`. Store that private key offline/in a protected recovery vault. Put only its public recipient in `.env` as `BACKUP_RECIPIENT`.
5. Keep `PDS_VOLUME_NAME=idun-pds-data` stable. Never use `docker compose down -v`, delete the volume, or start a second writer. Suspend deployments, Risved restarts and host automation during backups/restores; the repository lock only coordinates its own scripts.

Host-based Caddy:

```sh
docker compose config -q
docker compose pull
docker compose up -d
curl --fail http://127.0.0.1:2583/xrpc/_health
```

Containerized Caddy on network `risved`:

```sh
docker network inspect risved
docker compose -f compose.yaml -f compose.risved.yaml config -q
docker compose -f compose.yaml -f compose.risved.yaml pull
docker compose -f compose.yaml -f compose.risved.yaml up -d
```

Use `PDS_COMPOSE_FILES=compose.yaml,compose.risved.yaml` when running the operational scripts in this topology. The scripts use the comma-separated file list when locating/stopping/starting the container. `compose.local.yaml` must never be enabled in production.

## Caddy and network access

Merge [deploy/Caddyfile.fragment](../deploy/Caddyfile.fragment) as a single site through the existing control plane. For host-based Caddy change the upstream to `127.0.0.1:2583`; for Caddy on network `risved` use `idun-pds:3000`. If it must dial `host.docker.internal`, loopback publishing is insufficient: use the direct shared-network path instead of exposing the PDS port on every host interface.

The fragment preserves the Host header, allows 320 MB bodies for the upstream 300 MiB blob cap, disables response buffering and stream timeouts, and uses Caddy's native WebSocket upgrade handling. Public `com.atproto.admin.*` and invite-creation endpoints return 403. All normal PDS, OAuth, discovery, sync and reporting routes remain reachable. No proxy authentication is placed in front of those public routes. Do not cache authenticated XRPC/OAuth responses. Keep proxy access logs free of Authorization headers, OAuth callback query parameters and request bodies.

Inspect the PDS's actual immediate proxy peer address and configure `PDS_TRUSTED_PROXIES` with only that IP/CIDR. Recreate the PDS after changing it. Never set blanket trust or disable IP rate limits. Confirm that spoofed forwarding headers from an external client cannot select arbitrary rate-limit IPs. Proxy trust cannot be fully validated locally without the real Risved topology.

Only ports 80/443 belong on the public firewall for this service. Keep the PDS host port on loopback and Docker/Caddy administration private. A shared Docker network is a host trust boundary: restrict who can start containers on it. Use SSH host key verification and limited operator accounts for maintenance.

## DNS, checks and monitoring

Point only `pds.idun.org` A/AAAA records to the chosen host. Do not publish an AAAA record unless IPv6 reaches Caddy correctly. Follow [domains.md](domains.md) for per-account TXT records.

After TLS provisioning:

```sh
./scripts/health-check.sh
./scripts/disk-check.sh
curl --fail https://pds.idun.org/.well-known/oauth-protected-resource
curl --fail https://pds.idun.org/.well-known/oauth-authorization-server
```

Check public administrative endpoints return 403, a media upload below the PDS cap is accepted after authentication, an oversized upload is rejected, and `com.atproto.sync.subscribeRepos` stays connected and delivers frames through Caddy. Use the [federation runbook](federation.md). HTTP 101 alone does not establish stream delivery.

Docker probes health every 30 seconds; they mark the container unhealthy but do not restart an unhealthy process automatically. Install the supplied [monitor service/timer](../deploy/idun-pds-monitor.service) and [backup service/timer](../deploy/idun-pds-backup.service), adjust `/opt/idun-pds`, Bun `PATH`, and Compose file list, and enable the timers with the host's systemd manager. Connect failed service units, health status, TLS expiry, backup age, disk/inode usage and host disk I/O to Risved's existing alert channel. The timers write to journald; alert delivery is an external setup step. They do not send messages on their own.

Container logs rotate at 10 MB × 3. Inspect production logs through Risved once its MCP is connected. Keep debug/request-body logging disabled. Monitor backup jobs and perform regular recovery drills as described in [backup-restore.md](backup-restore.md).
