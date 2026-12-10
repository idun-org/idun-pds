# Zod advisory assessment and SDK input mitigation

Reviewed **2026-12-10** for **GHSA-mrhx-c7xc-m3w5 / CVE-2023-54404**. This is a scoped application mitigation, **not an upstream Zod patch or a false-positive dismissal**. The raw package audit still reports Zod 3.25.76.

## What actually applies

The official SDKs import `zod` from the package root, which resolves to the v3 API in 3.25.76. The package also contains unused v4 subpaths. That distinction alone does not clear the risk: v3 `ZodArray` still visits every element and accumulates its errors even after reporting a `.max()` failure. Our bounded reproduction uses 64 invalid elements with a maximum of four and confirms 64 element visits and 65 issues, without attempting an OOM.

SDK DID documents, OAuth discovery metadata and JWKS contain arrays of remotely supplied values, several without schema length limits. Another AT Protocol operator can supply those values during identity/OAuth discovery. The CLI-only design limits impact to the operator's process, but remote inputs can still amplify memory/CPU use.

Upstream's [original v3 report](https://github.com/colinhacks/zod/issues/1872) describes the same problem. The [v4 size-check fix](https://github.com/colinhacks/zod/pull/6652) rejects constrained collections before parsing elements but explicitly leaves unbounded collections unchanged. Neither dismissing v3 as unaffected nor backporting only `.max()` early rejection would adequately protect these paths. The current [advisory range](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) remains `<4.6.6`.

## Compatible mitigation

`examples/sdk-fetch.ts` bounds remote inputs **before SDK/Zod response validation**. It is installed in the official Node OAuth client, HTTP handle fallback, DID/authorization/resource discovery, token/authenticated session requests, and the public AppView Agent. It uses the official `@atproto-labs/fetch-node` protected transport without disabling HTTPS, DNS/unicast, redirect-hop, PKCE, state, issuer or DPoP protections. HTTP handle resolution receives the same protected transport explicitly to avoid nested dispatchers.

SDK and Zod versions remain unchanged. Two already-installed official transport helpers are declared direct dependencies at their existing versions. No package implementation, PDS source or Docker image is patched or forked.

| Resource | Enforced limit per response |
| --- | --- |
| Actual decompressed body | 256 KiB, independent of Content-Length |
| JSON nesting | 32 levels |
| JSON values | 4,096 |
| Single array | 128 entries |
| Total array entries | 512 across the whole document |
| Single object | 128 properties |
| Full network/body deadline | 10 seconds, respecting caller cancellation |
| Decoded compact-JWT JSON | Shares depth/node/array budgets, with a 256 KiB decoded-byte budget |

Streams are consumed into a fixed-size buffer and cancelled on byte/time failure. JSON-looking bodies are inspected despite false Content-Type. JWT headers/claims are checked before the SDK can decode them into another Zod path. Non-JSON HTTP handle DID bodies remain supported. Error messages exclude response data, request URLs, headers and credentials. DPoP challenges, status, content types and cloneable bodies are preserved.

These are resource limits for this toolkit's small JSON CLI examples, not every possible SDK API, bulk export or large feed page. The implemented profile, small author-feed/post reads, discovery and OAuth post-creation flow are supported and tested. An unusually large but otherwise valid response is rejected safely. Future bulk/media/provisioning integrations must define limits and review this mitigation rather than bypass it.

## Verification

`bun run test:security` covers:

- The actual v3 parser's baseline amplification.
- A 100,000-entry malicious OAuth discovery array rejected before SDK parsing, including with a false MIME type.
- Nested fan-out, total nodes, object width/depth and JWT-encoded arrays.
- Decompressed/chunked bytes with absent/false length headers, cancellation and stalled bodies.
- Valid OAuth metadata, DID resolution and public Agent responses.
- A fully synthetic official-SDK OAuth round trip: PKCE verifier/challenge, unknown-state rejection, issuer-bound discovery, DPoP nonce retry, session creation and an authenticated standard post write. No real accounts or public records are created.
- Real native dispatcher rejection of private IPs and insecure HTTP.
- Policy refusal of changed versions/lockfiles, expired reviews, other advisories/packages and malformed scanner failures.

The public `bsky.app` profile/feed example also succeeds through the guarded transport. This does not claim live Idun federation or a real-user OAuth sign-in.

## Audit policy and review deadline

`bun run audit:raw` remains an unfiltered `bun audit` and returns nonzero for this advisory. `bun run audit:dependencies` first runs security regression tests, then performs the raw JSON audit and evaluates a single mitigation review in `security/dependency-exceptions.json`.

The review applies only to **GHSA-mrhx-c7xc-m3w5**, package **zod**, installed version **3.25.76**, and the **exact SHA-256 of the entire reviewed Bun lockfile**. It expires at **2027-01-09 00:00 UTC**. New advisories, changed package/version/lockfile, scanner errors, malformed output and expiry fail CI. Success explicitly says the raw audit is not clean. Dependabot alerts stay enabled; no GitHub alert is globally dismissed and no package-wide ignore is used.

Remove the exception when a compatible upstream SDK/Zod update clears the raw audit. Re-review sooner if SDK usage, input paths, limits or dependencies change; every lockfile update requires renewed review. Do not extend the deadline or replace the lock hash merely to turn CI green.

## Independent PDS image

This assessment covers the repository's SDK/example graph and entry points. The independently versioned official PDS container has its own dependencies, request limits and security posture. Its image is unchanged; this mitigation does not patch its internals or certify it free of this or other vulnerabilities. Continue following upstream PDS/image advisories and deployment acceptance procedures.
