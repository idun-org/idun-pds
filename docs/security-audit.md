# Open-source release security audit

Reviewed **2026-12-10**. Repository visibility remains **private**. Preparing this source for publication does not deploy a PDS or establish live federation.

## Secret and operational-data review

The audit covers the repository's working tree, tracked-file inventory and complete reachable Git history, using Gitleaks **8.30.1** with redacted matches. The scanner release was downloaded from the official project and its archive checksum verified against the release checksum list. History scans use `--all --full-history`; the directory scan excludes installed third-party dependencies and `.git` object storage, which are outside the project's working-tree source. Ignored environment/operational files are not exempted by the scanner configuration.

The initial history scan of `f681652` and the prepared working-tree scan both found **zero secrets**. Tracked sensitive-path review and representative ignored-path checks also passed; source and history scans are repeated when committing the prepared release. Scanner reports remain outside Git. No credentials were found requiring rotation or history removal. Pattern scanning cannot prove the absence of all private data, so the file inventory and configuration examples are reviewed separately.

Only placeholder generic environment values and explicitly identified public Idun domain examples are intended for publication. Generated environment files, private/PLC/JWT keys, credentials, SQLite/databases, account repositories/exports, blobs, backups, logs, cloud credentials and infrastructure state are excluded by `.gitignore`. Exclusions do not remove previously tracked data; the historical scan and tracked-path checks remain required.

If a later scan finds credentials, follow [SECURITY.md](../SECURITY.md): revoke/rotate first, privately scope every affected ref/artifact, arrange reviewed history removal and clone replacement if needed, and repeat the audit. PLC/account signing keys require supported upstream recovery/rotation, not blind regeneration.

## Dependency advisory review

`bun audit --json` reports **GHSA-mrhx-c7xc-m3w5** for the locked `zod` **3.25.76** dependency. GitHub currently marks the affected range as `<4.6.6`, severity **high**, with first patched version **4.6.6**. [Official advisory](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5).

The pinned official `@atproto/api` 0.33.3 and `@atproto/oauth-client-node` 0.5.25 are also the latest registry releases checked at review time. Their SDK dependency graph requires Zod `^3.23.8`; the latest stable Zod 3 checked is 3.25.76. They import the Zod 3 API directly. A forced Zod 4 override would violate those declared ranges and is not accepted as a compatibility-preserving fix. No dependency vulnerability is suppressed or marked fixed.

The toolkit's SDK code is an operator-invoked example/identity verifier, not a public application server. That limits the exposed surface but does not establish that the advisory is inapplicable. The official PDS container has its own independent dependency graph and must also be assessed using upstream image advisories; the host SDK audit is not an image vulnerability scan or production security certification.

**Release action:** obtain an upstream-compatible fix or complete a documented maintainer risk assessment before declaring a clean release. Keep the dependency CI job failing visibly until resolved; do not make a breaking override, ignore the advisory or claim a clean dependency audit. No dependency versions or upstream source were changed in this task.

## GitHub security controls

- Dependabot vulnerability alerts: enabled and checked through the repository API.
- Automated dependency security fixes: enabled and checked through the API. Weekly version checks are configured for Bun, GitHub Actions and Compose; no automatic merging is enabled.
- Independent Gitleaks history and working-tree checks: supplied in CI, with full checkout history, read-only token permissions, SHA-pinned actions and no production credentials.
- GitHub secret scanning/push protection: enabling was rejected with HTTP 422, `Secret scanning is not available for this repository`. Re-evaluate the feature after publication or an appropriate security entitlement is available. Gitleaks provides an independent check meanwhile, not equivalent push protection.
- Private vulnerability reporting: the API returned HTTP 404 while the repository is private. GitHub documents this reporting feature for public repositories. Enable and verify it after publication. The owner confirmed **security@idun.org** as the monitored private disclosure address, now documented in `SECURITY.md`; reporting does not depend on GitHub's public-repository feature.

No repository visibility change, security-product purchase, organisation transfer or production change is included.

## Licensing review

Original work is AGPL-3.0-only as requested, with the complete GNU licence, SPDX/copyright notices, package metadata and contribution terms. The upstream PDS's independent MIT OR Apache-2.0 declaration/copyright and licence texts are copied unchanged from the pinned source revision under `LICENSES/upstream-pds`. SDK/dependency licences and supplied notices are inventoried separately by `bun run licenses`; installed-platform differences are documented. No upstream PDS source/image is relicensed or vendored.

## Release checklist

- [x] Complete source/history secret and sensitive-path scans; retain only this non-sensitive summary.
- [x] Verify custom-domain configuration, type/unit tests, container persistence/recovery and proxy configuration locally.
- [ ] Resolve the dependency advisory or obtain a documented maintainer risk assessment.
- [x] Confirm a monitored private disclosure address: security@idun.org.
- [ ] Enable/test optional GitHub private reporting when available after publication.
- [ ] Re-check GitHub secret scanning/push protection availability after any approved publication.
- [ ] Publish only after the remaining release prerequisites and security decisions are satisfied; repository is still private.

## Functional validation

`bun install --frozen-lockfile`, type checking, eight Bun tests plus one Node OAuth test, shell syntax checks, licence/SPDX coverage, generic environment exclusions and Caddy adaptation/validation all passed. Caddy was validated with a different example hostname and operator-selected upstream. The actual pinned PDS container suite passed registration/admin guards, invite persistence, encrypted cold backup, wrong-key/nonempty-target rejection, checksum restoration, encryption-failure restart and restored database/blob/credential startup. Test resources were cleaned up. No PDS image, dependency versions, production credentials or operational state were changed.

Production deployment, real social accounts, SMTP, operator-specific proxy trust and live external federation remain separate operator acceptance work in [acceptance.md](acceptance.md).
