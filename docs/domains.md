# Domains and account identity

The service hostname is `pds.idun.org`; handles are independent. The pinned release reads a comma-separated `PDS_SERVICE_HANDLE_DOMAINS` list whose entries must begin with a dot:

```text
PDS_SERVICE_HANDLE_DOMAINS=.idun.org,.vionio.com,.indlaeg.dk
```

Each account gets a new `did:plc` and repository, e.g. `alfred.idun.org`, `alfred.vionio.com` and `alfred.indlaeg.dk`. The PDS uses one canonical handle per DID. Use a distinct email address or controlled email alias for each account because upstream email uniqueness is enforced.

`inlagg.se` is illustrative and disabled. Before enabling a Swedish namespace, confirm ownership and whether the intended domain is ASCII `inlagg.se` or a Unicode domain such as `inlägg.se`. Convert the exact owned domain to its IDNA A-label using a standard IDNA implementation and verify the resulting authoritative DNS zone and certificate coverage. Do not assume the Unicode and ASCII domains are interchangeable.

## First accounts: individual TXT records

Create each account through the helper, then publish the DID returned by the PDS. Service-domain handles can be created before their TXT record exists; do not claim readiness until external resolution succeeds.

| Record name | Type | Value |
| --- | --- | --- |
| `pds.idun.org` | A/AAAA | Selected Hetzner/Caddy address |
| `_atproto.alfred.idun.org` | TXT | `did=did:plc:<first-account-id>` |
| `_atproto.alfred.vionio.com` | TXT | `did=did:plc:<second-account-id>` |
| `_atproto.alfred.indlaeg.dk` | TXT | `did=did:plc:<third-account-id>` |

Use the exact DID from account creation, not the placeholder text. The TXT value is `did=...`; the `@` prefix used to display a handle is never part of DNS. Publish a single authoritative `did=` value for a handle and wait for caches. A handle needs no A/AAAA record, website or TLS certificate when it resolves using TXT.

## Optional HTTPS resolution

At `https://alfred.vionio.com/.well-known/atproto-did`, serve the raw matching DID as the body of a successful HTTPS response, preferably `text/plain`. Do not include `did=`, JSON or HTML. Preserve the existing website and route only this exact path. Use a valid certificate for that individual hostname. When proxying just this endpoint to the PDS, preserve the original Host header and test the response; do not redirect the entire hostname to `pds.idun.org`.

DNS TXT and HTTPS are both official resolution mechanisms. The initial deployment uses TXT; the verification script can additionally require HTTPS with `VERIFY_HTTPS=1 bun run verify:identity ...`. If both are configured they must agree. The SDK performs normal handle resolution and reverse-DID validation; the script also checks for conflicting TXT answers.

## Verification

```sh
dig +short TXT _atproto.alfred.idun.org
bun run verify:identity alfred.idun.org alfred.vionio.com
# After configuring individual HTTPS endpoints:
VERIFY_HTTPS=1 bun run verify:identity alfred.idun.org alfred.vionio.com
```

For every account require: handle → matching DID; `https://plc.directory/<DID>` → matching `id`, `alsoKnownAs` containing `at://<handle>`, and the `#atproto_pds` service of type `AtprotoPersonalDataServer` pointing to `https://pds.idun.org`. Verify independent DIDs across test accounts. The PDS itself also exposes `com.atproto.identity.resolveHandle`; test that it agrees with an independent resolver. A successful account-creation response alone is insufficient.

## Reservations and wildcard policy

The administrative tooling refuses `www`, `api`, `auth`, `mail`, `pds`, `admin`, `docs` and `verify` in every enabled namespace. Upstream also has its own reserved list. Keep invite codes with administrators and create initial accounts through these tools rather than distributing general signup invitations. Audit reservations again before allowing user-driven provisioning.

Do not add `*.idun.org`, `*.vionio.com`, `*.indlaeg.dk` or any other wildcard routing/DNS rule without inventorying existing websites, services, mail and certificates. Prefer individual TXT records indefinitely where practical. The local Risved source supports wildcard route generation, but installed wildcard certificate capability and DNS-provider credentials were not verified. None is needed for TXT-only handles. If automated HTTPS handle endpoints later need wildcard certificates, add scoped DNS-01 issuance for the exact zones to the existing Caddy deployment, or provision individual host certificates; do not give the PDS control of host TLS or overwrite existing wildcard routes.

References: [identity](https://atproto.com/guides/identity), [handle specification](https://atproto.com/specs/handle), [DID specification](https://atproto.com/specs/did).
