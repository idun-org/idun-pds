# Hostnames, handles and multiple domains

Set the PDS hostname independently from account namespaces, using domains you control:

```text
PDS_HOSTNAME=pds.example.org
PDS_SERVICE_HANDLE_DOMAINS=.example.org,.example.net
```

Replace these reserved example domains. The pinned release accepts comma-separated domains with a leading dot. Each independently created account receives its own `did:plc` and repository: `alice.example.org` and `alice.example.net` are separate accounts, not multiple canonical handles for one DID. Use a distinct email address or controlled email alias per account because upstream enforces email uniqueness.

Idun's optional public domain configuration is in [examples/idun.env.example](../examples/idun.env.example). Other operators do not need to enable it. Confirm the exact owned ASCII/IDNA domain and authoritative DNS zone before adding any Unicode namespace; similar-looking ASCII and Unicode domains are not interchangeable. No Swedish namespace is enabled by the example.

## Individual TXT records

Start without wildcard routing. Create accounts using the helper and publish the DID returned for each:

| Record name | Type | Value |
| --- | --- | --- |
| `pds.example.org` | A/AAAA | Your proxy's public address |
| `_atproto.alice.example.org` | TXT | `did=did:plc:<first-account-id>` |
| `_atproto.alice.example.net` | TXT | `did=did:plc:<second-account-id>` |

Use actual DIDs, not these placeholder strings. Do not include an `@` in DNS. Publish a single authoritative `did=` value per handle and allow for cache propagation. A TXT-resolved handle requires no A/AAAA record, website or certificate of its own. A service-domain account may be created before its TXT exists; it is not ready until independent resolution succeeds.

## Optional HTTPS resolution

Serve the raw matching DID at `https://alice.example.org/.well-known/atproto-did` with a successful HTTPS response, preferably `text/plain`. Do not include `did=`, JSON or HTML. Use a certificate for that hostname and preserve its website. If proxying this exact endpoint to the PDS, preserve the original Host header and verify the result rather than redirecting the entire hostname.

DNS TXT and HTTPS are both official resolution mechanisms. The initial workflow uses TXT. If both are present they must agree.

```sh
dig +short TXT _atproto.alice.example.org
bun run verify:identity alice.example.org alice.example.net
# Require the optional individual HTTPS endpoints too:
VERIFY_HTTPS=1 bun run verify:identity alice.example.org alice.example.net
```

The verifier derives the expected PDS from your `.env` `PDS_HOSTNAME`, checks distinct valid PLC DIDs, uses the official SDK's independent handle/DID resolution, checks reverse `at://<handle>` aliases and the typed `#atproto_pds` service, and rejects conflicting TXT answers. Test that the PDS's own `com.atproto.identity.resolveHandle` agrees. A successful account-creation response alone is insufficient.

## Reserved names and wildcards

The tools reserve `www`, `api`, `auth`, `mail`, `pds`, `admin`, `docs` and `verify` in every namespace; upstream also maintains its own list. Keep initial one-use invites with administrators and create accounts through the helper. Audit reservations again before future user-driven provisioning.

Inventory websites, services, mail and certificates before adding wildcard DNS or routes. Prefer individual TXT records. For automated HTTPS handles verify the installed proxy's wildcard certificate support and use narrowly scoped DNS-01 issuance for the exact zones, or individual certificates. Do not give the PDS control of host TLS or overwrite existing wildcard routes.

References: [identity](https://atproto.com/guides/identity), [handle specification](https://atproto.com/specs/handle), [DID specification](https://atproto.com/specs/did).
