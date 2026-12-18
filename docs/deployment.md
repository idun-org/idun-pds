# Docker Compose and optional Risved deployment

## Independent operation

Use any compatible Linux/Docker host with public HTTPS and DNS control. Idun accounts, Workshop Europa organisation IDs, Hetzner identifiers and Risved credentials are not required. The base Compose deployment is independent of Risved; `compose.risved.yaml` is an optional shared-proxy network attachment. The public image is used unchanged, with one writer and one persistent volume. Do not run multiple PDS replicas against the same SQLite state.

Prepare `.env` and `.env.secrets` as described in the README. Set your own hostname, service name, handle domains and contact. Replace placeholder domains before deployment. Add both `PDS_EMAIL_SMTP_URL` and `PDS_EMAIL_FROM_ADDRESS` to `.env.secrets`; moderation email settings are also configured in pairs. Verify email delivery before user onboarding. Generate an age identity on a separate trusted machine and put only its public recipient in `.env`. Before enabling backups, follow the signing-key, independent backup ID and monotonic sequence setup in [backup and recovery](backup-restore.md); age recipient encryption alone does not authenticate backup origin.

## Conventional Compose

```sh
docker compose config -q
docker compose pull
docker compose up -d
curl --fail http://127.0.0.1:2583/xrpc/_health
```

`PDS_BIND_ADDRESS` defaults to `127.0.0.1` and `PDS_HOST_PORT` to `2583`. Keep the port private. The container listens on port 3000; all account databases, repositories, keys and blobs persist in `/pds`. The Docker volume defaults to `idun-pds-data`; change `PDS_VOLUME_NAME` before initial deployment if desired, then keep it stable. Never remove the production volume or use `docker compose down -v`.

Use [deploy/Caddyfile.fragment](../deploy/Caddyfile.fragment) with an existing Caddy installation. Provide **Caddy's process** with `PDS_HOSTNAME=pds.example.org` and `PDS_PROXY_UPSTREAM=127.0.0.1:2583` (using your real hostname/private port). Copying `.env` does not automatically configure a separate Caddy service: set these non-secret values in its service/container environment. Do not source `.env` as a shell script. The fragment uses Caddy environment substitution; the upstream defaults to loopback if omitted. Merge only this site, preserve unrelated sites and use the proxy's supported validation/reload process.

Another reverse proxy may be used if it meets the requirements below. Reuse its TLS infrastructure rather than starting an upstream installer that takes control of host ports 80/443.

## Risved or another shared Docker proxy

The optional overlay attaches the PDS to an existing external network. Defaults preserve the previously prepared Risved deployment:

```text
PDS_PROXY_NETWORK=risved
PDS_PROXY_ALIAS=idun-pds
PDS_PROXY_UPSTREAM=idun-pds:3000
```

Set these in `.env`, then independently provide `PDS_HOSTNAME` and `PDS_PROXY_UPSTREAM` to Caddy. For a different organisation/network, choose your own network name and a unique alias, and set the matching upstream. Compose does not create the external network.

```sh
docker compose -f compose.yaml -f compose.risved.yaml config -q
docker compose -f compose.yaml -f compose.risved.yaml pull
docker compose -f compose.yaml -f compose.risved.yaml up -d
PDS_COMPOSE_FILES=compose.yaml,compose.risved.yaml ./scripts/disk-check.sh
```

Operational scripts accept `PDS_COMPOSE_FILES` as a comma-separated file list. Add the same value to the sample systemd units when using the overlay; they default to conventional Compose. `compose.local.yaml` must never be enabled in production.

Register the scoped proxy route through Risved's supported control plane and verify it survives reconciliation. Do not send this repository through an application build pipeline that generates/replaces its Dockerfile: deploy the pinned upstream image and preserve its state volume. Do not replace Risved's full Caddy configuration, provision PostgreSQL for the PDS or change other applications.

If the installed Risved release cannot manage an external image/Compose service, use its existing host administration path for Compose. If its route schema cannot retain admin path denial, streaming and body limits, the smallest change is support for those settings on this one externally managed service route. Installed support and production access require operator verification. No Risved source or production configuration is changed here.

## Proxy, TLS and trust requirements

- Serve your configured hostname with valid HTTPS and public OAuth/discovery/sync endpoints.
- Preserve the original Host header and native WebSocket upgrade handling. Disable response buffering and streaming timeouts for subscription streams.
- Allow at least the upstream 300 MiB blob cap; the Caddy example allows 320 MB. Test authenticated uploads and rejection of oversized bodies.
- Deny public `com.atproto.admin.*` and invite-creation endpoints. Admin tools use loopback over SSH. Keep normal PDS/OAuth/reporting routes public, without proxy authentication or caching authenticated responses.
- Set `PDS_TRUSTED_PROXIES` to only the actual immediate proxy IP/CIDR after inspecting networking. Never trust every address or disable upstream IP rate limits. Recreate the PDS after changing this setting and test spoofed forwarding headers externally.
- Keep Docker/proxy administration private. Do not publish the PDS port on all host interfaces to work around routing. Prefer direct shared-network proxying when Caddy is containerized; loopback publishing is not reachable through `host.docker.internal` on every topology.
- Keep proxy logs free of credentials, request bodies and sensitive OAuth queries. Restrict who can attach containers to a shared network.

## DNS, checks and operations

Point your PDS hostname's A/AAAA records to the proxy host. Publish AAAA only when IPv6 works. Configure individual handle TXT records according to [domains.md](domains.md); wildcard DNS/TLS is unnecessary for initial accounts.

After TLS provisioning run `./scripts/health-check.sh` and `./scripts/disk-check.sh`. Check `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server` at your public PDS URL. Verify public admin denial, upload limits, real WebSocket frames and sustained streams. Complete [federation acceptance](federation.md); HTTP 101 or local health alone is insufficient.

Install the supplied monitor/backup systemd services and timers if using systemd. Adjust the checkout location (`/opt/idun-pds` in samples), Bun PATH, Compose topology and schedule to your host. Docker probes health every 30 seconds; it marks an unhealthy container but does not automatically restart an unhealthy process. Connect failed checks, TLS expiry, backup age, disk/inode usage and host I/O to your own monitoring/alerting system, or Risved when available. Timers write to journald and do not send alerts on their own.

Container logs rotate at 10 MB × 3. Restrict access and keep debug/body logging disabled. Follow [backup and recovery](backup-restore.md) and [controlled updates](updating.md). Host providers and identity providers remain optional choices.
