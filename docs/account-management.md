# Account administration

Run from the deployment checkout. The helpers use supported XRPC APIs of the pinned upstream image, not SQL or private database access. Administrative requests use HTTP Basic `admin` credentials read from mode-0600 `.env.secrets` and are accepted by the helper only over loopback. For a remote server, prefer running the tools over SSH. Alternatively forward a port using `ssh -L 12583:127.0.0.1:2583 <operator>@<host>` and set `PDS_ADMIN_URL=http://127.0.0.1:12583`; keep the same protected credential file on the operator machine. Never expose a public admin URL.

## Initial accounts

```sh
./scripts/create-invite.sh
./scripts/create-account.sh alice.example.org
./scripts/create-invite.sh
./scripts/create-account.sh alice.example.net
./scripts/create-invite.sh
./scripts/create-account.sh alice.example.com
```

Invites default to one use; an optional count of 1–100 is supported. Treat codes as credentials. The account helper prompts for a unique email, hidden invite code and hidden password, confirms the password, then calls `com.atproto.server.createAccount`. It does not supply an existing DID, so upstream creates a new PLC identity and repository for each account. It prints only DID and handle, discarding returned session tokens. Record the password in the account owner's password manager, never in deployment files or logs. Do not run interactive account creation with shell tracing, a session recorder or CI output capture.

The service remains invite-only at the Compose layer. It does not automatically grant new invites to users. Initial invitations stay with trusted administrators. Never disable `PDS_INVITE_REQUIRED`, including temporarily during setup.

Publish TXT records from the returned DIDs and run [identity verification](domains.md). Each test account needs its own email/alias and password. No real test accounts were created during local tooling validation.

## Inventory, status and moderation actions

```sh
bun run admin list-accounts
bun run admin inspect-account did:plc:REPLACE_WITH_REAL_24_CHARACTER_ID
bun run admin suspend-account did:plc:REPLACE_WITH_REAL_24_CHARACTER_ID
bun run admin unsuspend-account did:plc:REPLACE_WITH_REAL_24_CHARACTER_ID
bun run admin deactivate-account did:plc:REPLACE_WITH_REAL_24_CHARACTER_ID
bun run admin activate-account did:plc:REPLACE_WITH_REAL_24_CHARACTER_ID
bun run admin change-handle did:plc:REPLACE_WITH_REAL_24_CHARACTER_ID alice.example.net
```

Use actual lowercase base32 DIDs; these command placeholders are intentionally invalid. Listing paginates `com.atproto.sync.listRepos`, including inactive repositories, and obtains handles through `com.atproto.admin.getAccountInfo`. This PDS does not implement `admin.searchAccounts`. Inspection combines `getAccountInfo` and `getSubjectStatus`. Suspension applies an administrative takedown through `updateSubjectStatus`; deactivation uses that endpoint's `deactivated` field. These actions change account availability; record a private operational reason before performing them. No delete-account command is included.

Handle changes use `com.atproto.admin.updateAccountHandle`, which performs the supported upstream update. The helper limits changes to enabled service domains and preserves reserved names. Custom independently owned handles can later be managed through official clients using `com.atproto.identity.updateHandle` after proving control. Do not directly alter database handles or DID documents. Update/remove old TXT and HTTPS records as appropriate, wait for propagation, and verify both directions before announcing a changed handle. A handle change preserves the DID; creating another branded account creates another DID.

The configured reporting service is Bluesky's existing moderation endpoint. Compatible clients use `com.atproto.moderation.createReport`; maintain a monitored operator contact and an abuse handling procedure. Hosting obligations and local takedown decisions stay with the operator; forwarding a report does not promise automatic action on this PDS.

The official image also bundles `goat pds admin` for upstream administration. Use `docker compose exec pds goat pds admin --help` to inspect its exact release-specific interface. Avoid passing credentials as CLI flags; these helpers provide the safer initial operational path.
