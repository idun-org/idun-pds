# Operator acceptance checklist

Local toolkit validation is separate from production deployment and live federation. Record your own non-sensitive evidence here or in a private operational record. Never commit passwords, invitation codes, tokens, private identity links or account data.

## Local verification

As of 2026-12-10, the original pinned PDS was verified with health and closed registration checks, actual no-invite signup rejection, administrative authentication, invite persistence after restart, encrypted cold backup, wrong-key/nonempty-target rejection, checksum-verified restore, restart after encryption failure and booting restored database/blob/credential state. The public SDK example also resolved and read the existing external `bsky.app` profile/feed without publishing.

Open-source preparation adds custom-host configuration validation, SPDX/licence notices, source/history secret scans and CI. Current security findings and release prerequisites are recorded in [security-audit.md](security-audit.md). Local functional tests do not clear dependency advisories or prove live account recovery/federation.

## Infrastructure

- [ ] Your public PDS hostname is reachable over valid HTTPS.
- [ ] Health succeeds; `describeServer` confirms invites are required and your intended handle domains are listed.
- [ ] PDS storage and representative blobs survive restart/redeployment.
- [ ] A full encrypted recovery drill with real account repositories/keys succeeds in isolation.
- [ ] Public admin/invite-creation routes are denied; protected loopback administration works.
- [ ] Proxy peer trust, spoofed forwarding headers, upload limits and sustained WebSocket stream frames are checked externally.
- [ ] SMTP confirmation/recovery and abuse contacts work.
- [ ] Monitoring, disk/inode checks, off-host backups, failure alerts and controlled updates are installed.

## Identity

- [ ] Create two independent accounts with handles in domains you control.
- [ ] Their PLC DIDs and repositories are distinct.
- [ ] TXT/optional HTTPS records resolve to the right DIDs.
- [ ] DID aliases resolve back to the same handles and identify your configured PDS.
- [ ] `bun run verify:identity` succeeds for both handles using your `.env`.

## Federation

- [ ] Sign in through a compatible Bluesky client using your own hosting provider URL.
- [ ] Publish a public test post and record its URI/CID.
- [ ] An externally hosted user can find/read that exact post, follow the account and exchange replies.
- [ ] The OAuth example can publish with browser consent and retrieve the exact URI/CID through the external AppView and author feed.
- [ ] Relay discovery and actual sync-stream delivery are confirmed independently.

## Independence and privacy

- [ ] PDS login and operation work without Idun or another optional identity provider.
- [ ] Government identity and private application data are absent from public repositories.
- [ ] Upstream PDS source/image remains unmodified and independently licensed.
- [ ] Future provisioning/identity associations use supported APIs, without database access or a mandatory hosted Idun dependency.

The optional Idun deployment still needs its own production DNS/TLS, SMTP, accounts, real-account restore and live federation acceptance. This repository's preparation does not establish those results or change production services.
