# Upstream verification record

Reviewed 2026-12-10 against official sources and the actual downloaded image, not just documentation for `main`.

| Item | Verified value |
| --- | --- |
| Upstream repository | [bluesky-social/pds](https://github.com/bluesky-social/pds) |
| Immutable image | `ghcr.io/bluesky-social/pds:0.4.600@sha256:56a265473c54e76aa69902f73a6ec6eb44d90b49a40526a725bcf69ec3e22f93` |
| Image source revision | [`f3ce8887cbcecf7cda942d482d1c536b7e725fe1`](https://github.com/bluesky-social/pds/tree/f3ce8887cbcecf7cda942d482d1c536b7e725fe1) |
| Image OCI creation timestamp | `2026-11-30T22:41:22.554Z` |
| Bundled PDS package | `@atproto/pds` `0.6.0` |
| Registry tags checked | `0.4` and `0.4.600` returned the pinned multi-architecture digest |
| Official application SDK | `@atproto/api` `0.33.3` |
| Official OAuth SDK | `@atproto/oauth-client-node` `0.5.25` |

The upstream installation repository's default Compose file used `ghcr.io/bluesky-social/pds:0.4` at review time. It also starts host-network Caddy and an updater; neither is carried into this shared-host deployment. A numeric Git tag sort alone was misleading (`v0.4.5069` bundles an older PDS); the selected digest follows the official deployment channel and has an explicit matching image version.

The image's `@atproto/pds/dist/config/env.js` and `config.js` were inspected. The following configured options exist in that release:

- Service: `PDS_HOSTNAME`, `PDS_PORT`, `PDS_SERVICE_NAME`, `PDS_CONTACT_EMAIL_ADDRESS`, `PDS_DEV_MODE`, `PDS_TRUSTED_PROXIES`.
- State: `PDS_DATA_DIRECTORY`, `PDS_ACTOR_STORE_DIRECTORY`, `PDS_BLOBSTORE_DISK_LOCATION`, `PDS_BLOBSTORE_DISK_TMP_LOCATION`, `PDS_BLOB_UPLOAD_LIMIT`.
- Identity/network: `PDS_SERVICE_HANDLE_DOMAINS`, `PDS_DID_PLC_URL`, `PDS_CRAWLERS`, `PDS_BSKY_APP_VIEW_URL`, `PDS_BSKY_APP_VIEW_DID`, `PDS_REPORT_SERVICE_URL`, `PDS_REPORT_SERVICE_DID`.
- Security: `PDS_INVITE_REQUIRED`, `PDS_RATE_LIMITS_ENABLED`, `PDS_DISABLE_IP_RATE_LIMITS`, `PDS_DISABLE_SSRF_PROTECTION`, `PDS_JWT_SECRET`, `PDS_DPOP_SECRET`, `PDS_ADMIN_PASSWORD`, `PDS_PLC_ROTATION_KEY_K256_PRIVATE_KEY_HEX`.
- Email: `PDS_EMAIL_SMTP_URL`, `PDS_EMAIL_FROM_ADDRESS`, `PDS_MODERATION_EMAIL_SMTP_URL`, `PDS_MODERATION_EMAIL_ADDRESS`.

`LOG_ENABLED`/`LOG_LEVEL` are upstream logging settings. Compose/Docker variables (`PDS_VOLUME_NAME`, `PDS_BIND_ADDRESS`, `PDS_HOST_PORT`, `COMPOSE_PROJECT_NAME`), backup recipient/path and disk threshold are operator configuration, not PDS API settings. Required keys are generated locally and never checked into this record.

The image's admin route implementations were also inspected: `createInviteCode`, `createAccount`, `getAccountInfo`, `getSubjectStatus`, `updateSubjectStatus`, `updateAccountHandle`, and `sync.listRepos`. `admin.searchAccounts` is not present and is not used. Initial account creation without an existing DID uses upstream PLC generation. The image enforces service-domain suffixes beginning with `.` and service account labels of 3–18 characters.

Documentation: [identity](https://atproto.com/guides/identity), [handles](https://atproto.com/specs/handle), [DIDs](https://atproto.com/specs/did), [OAuth](https://atproto.com/specs/oauth), [OAuth CLI tutorial](https://atproto.com/guides/oauth-cli-tutorial), [permission requests](https://atproto.com/guides/permission-requests), [official Node OAuth SDK](https://github.com/bluesky-social/atproto/tree/main/packages/oauth/oauth-client-node), [Caddy reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy), [Docker Compose services](https://docs.docker.com/reference/compose-file/services/), [age](https://github.com/FiloSottile/age).

Re-verify this record when selecting a new release. Image availability and local tests are not a guarantee of upstream long-term support or production federation.
