# Federation and live acceptance

Use the existing public network services, as configured by the upstream deployment defaults:

| Function | Service |
| --- | --- |
| PLC directory | `https://plc.directory` |
| Relay/crawler | `https://bsky.network` |
| Bluesky AppView | `https://api.bsky.app`, DID `did:web:api.bsky.app` |
| Public AppView reads | `https://public.api.bsky.app` |
| Report service | `https://mod.bsky.app`, DID `did:plc:ar7c4by46qjdydhdevvrndac` |

`PDS_CRAWLERS` tells the PDS which upstream crawlers to notify. Configuration is not proof of network indexing. If initial discovery is delayed, use the relay's supported `com.atproto.sync.requestCrawl` request with `{"hostname":"pds.example.org"}` and inspect the response and relay policy. Do not hammer relays, bypass network limits or deploy a relay/AppView as a workaround.

## Live test sequence

1. Run the public health check and inspect `describeServer`. Confirm HTTPS, closed registration, service domains and OAuth discovery. Confirm public admin endpoints return 403 while the SSH/loopback admin path works.
2. Create `alice.example.org` and `alice.example.net` independently, configure TXT records and run `bun run verify:identity alice.example.org alice.example.net`. Confirm distinct valid PLC DIDs, separate repositories and the canonical PDS in both documents. Optionally add the third `example.com` account.
3. In Bluesky select a custom hosting provider and enter `https://pds.example.org`. Authenticate the first test account using upstream credentials and publish an explicitly public interoperability post. Record its AT URI, CID and timestamp without passwords/tokens.
4. Sign in as a separately hosted external Bluesky account. Find and read that exact post. Follow the hosted account, reply to it, and verify a reply from the hosted account in return. Test likes/replies as appropriate. Record only public DIDs, URIs and results. Do not mark this passed from the PDS's own `getRecord` response.
5. Run `bun run example alice.example.net` to verify public identity/profile/feed retrieval. Then run `bun run example alice.example.net --post "Public self-hosted PDS interoperability test"`, authenticate in the browser, and require the exact URI and CID in the external public AppView and author feed. The example fails rather than republishing if indexing times out. Inspect the URI before retrying.
6. Exercise `com.atproto.sync.subscribeRepos` over `wss://pds.example.org/xrpc/com.atproto.sync.subscribeRepos` from an external compatible client. Require actual stream frames, including a known new event, and a sustained connection through Caddy. Check representative media uploads/downloads and proxy size limits. A normal HTTP response or WebSocket upgrade is not enough.
7. Recreate/redeploy the pinned container and repeat health, inventory, repo-head and representative blob checks. Run an encrypted production recovery drill in isolation and record it. Check SMTP confirmation/recovery, abuse contact delivery, rate-limit headers and spoofed proxy header handling.

Keep evidence in [acceptance.md](acceptance.md): date, operator, host/release, public DIDs, AT URIs/CIDs, client version and the observed external result. Never store account passwords, refresh/access tokens, invite codes, private identity links or private logs there.

## Authentication boundaries

The PDS retains upstream password/session support and OAuth provider behavior. Bluesky compatibility must be verified with the actual client version. The integration example uses AT Protocol OAuth, PKCE/DPoP and the official SDK's identity/authorization-server discovery; no ordinary Idun OIDC token is accepted as AT Protocol authentication. Government identity systems and the Idun site may be offline without preventing PDS login or federation.

Until these tests pass on the real external network, status is **federation unverified**. Local container health, account inventory and backup tests are not federation evidence.
