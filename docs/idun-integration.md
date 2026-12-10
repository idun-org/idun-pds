# Optional identity-provider and Idun integration boundaries

This document describes optional future integrations, not a deployment dependency. The same API boundaries apply to Idun or another independent identity provider/provisioning service. No identity-provider integration is implemented by this task.

In the Idun example, Idun owns a private relationship between an internal user and one or more AT Protocol DIDs. The PDS owns repositories, social account credentials, signing keys, PLC operational keys and blobs. Never expose the PDS database to Idun, share its volume with the Idun application, or replicate private identity records into public repositories.

```text
Idun user (private internal identifier)
  ├─ Account A: DID A, alfred.vionio.com, pds.idun.org
  ├─ Account B: DID B, alfred.indlaeg.dk, pds.idun.org
  └─ External account: DID C, alfred.bsky.social, external PDS
```

The durable identity key is the DID. Handles and PDS endpoints are mutable. A future private Idun table can track internal user reference, DID, ownership-verification time/method, current cached handle/PDS and revocation status. Multiple DIDs can belong to one user. Constrain DID ownership according to Idun's product policy and do not infer ownership from a typed handle, matching email or shared display name.

## Provisioning a hosted account

A future server-only provisioning adapter can issue a one-use invite through `com.atproto.server.createInviteCode`, create the account through `com.atproto.server.createAccount`, record the returned DID privately, and guide the user through DNS/HTTPS verification for their selected handle. Design idempotency, rate limits, secure initial credential delivery, partial-failure recovery and an audit log before exposing that flow. Never deliver PDS administrator credentials to a browser. Idun should not retain user passwords or session responses in logs. Prefer upstream onboarding/OAuth authorization surfaces for user credential entry as their supported provisioning capabilities evolve.

Account creation and Idun linking are separate operations. A PDS account remains usable through compatible clients if Idun is unavailable. Use APIs from a narrow internal broker or protected network path; the public reverse proxy deliberately blocks administrative endpoints.

## Connecting an external account

Start AT Protocol OAuth using the account's handle or DID, let the official client discover the account's PDS and authorization server, and verify the callback with state, issuer, PKCE and DPoP through the SDK. Associate the **authenticated session DID** with the already authenticated Idun user only after explicit user intent. Store OAuth sessions encrypted in a private service with access controls, distributed refresh locks, revocation and expiry handling. Never ask for an external account's password. The loopback/in-memory stores in `examples/client.ts` are demonstration code, not a production session store.

A production web OAuth client needs public HTTPS client metadata, redirect URIs, appropriate client signing keys/JWKS, minimal permission scopes and protected server-side state/session storage. It must use AT Protocol OAuth SDKs; ordinary Idun OIDC ID/access tokens do not become PDS tokens. Request only permissions required by the product. Public profile/feed reads can use the existing public AppView without collecting account credentials.

## Identity provider possibilities

Idun can initially be a private account linking/provisioning service while every PDS retains upstream authentication. A later upstream IdP/entryway integration requires an explicitly supported AT Protocol authorization-server/entryway design, authenticated subject-to-DID binding, discovery, DPoP, recovery and migration compatibility. Do not treat the presence of entryway-related environment variables as a supported ordinary OIDC federation bridge. Review the then-current upstream architecture before enabling it. This v0.1 implements none of that behavior inside the PDS.

## Migration and verified identities

Migration is an explicit account-owner operation using the [official migration procedures](https://atproto.com/guides/account-migration). Transfer repository/blob state, establish the target account, use authorized PLC operations, check destination readiness, update service discovery and retire the old writer in the documented order. Preserve the DID and update Idun's cached endpoint from resolution. Do not equate backup restore with migration or require Idun login for portability. Document independent recovery custody for account owners before broader onboarding.

Any relationship with a verified Idun identity stays private by default, with separate access control, consent, retention and deletion policies. Do not publish CPR, BankID/AltID data, private internal IDs or attestations as profile fields, posts, handles or custom repository records. Government identity infrastructure has no dependency on this PDS or its storage.
