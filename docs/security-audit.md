# Open-source release security audit

Reviewed **2026-12-10**. Repository visibility is **public**, changed on 2026-12-10 after mitigation, green CI and fresh history/working-tree/workflow-log scans. Source publication does not deploy a PDS or establish live federation.

## Secret and operational-data review

The audit covers the repository's working tree, tracked-file inventory and complete reachable Git history, using Gitleaks **8.30.1** with redacted matches. The scanner release was downloaded from the official project and its archive checksum verified against the release checksum list. History scans use `--all --full-history`; the directory scan excludes installed third-party dependencies and `.git` object storage, which are outside the project's working-tree source. Ignored environment/operational files are not exempted by the scanner configuration.

The initial history scan of `f681652` and the prepared working-tree scan both found **zero secrets**. Tracked sensitive-path review and representative ignored-path checks also passed; source and history scans are repeated when committing the prepared release. Scanner reports remain outside Git. No credentials were found requiring rotation or history removal. Pattern scanning cannot prove the absence of all private data, so the file inventory and configuration examples are reviewed separately.

Only placeholder generic environment values and explicitly identified public Idun domain examples are intended for publication. Generated environment files, private/PLC/JWT keys, credentials, SQLite/databases, account repositories/exports, blobs, backups, logs, cloud credentials and infrastructure state are excluded by `.gitignore`. Exclusions do not remove previously tracked data; the historical scan and tracked-path checks remain required.

If a later scan finds credentials, follow [SECURITY.md](../SECURITY.md): revoke/rotate first, privately scope every affected ref/artifact, arrange reviewed history removal and clone replacement if needed, and repeat the audit. PLC/account signing keys require supported upstream recovery/rotation, not blind regeneration.

## Dependency advisory review

The raw `bun audit` still reports **GHSA-mrhx-c7xc-m3w5** for Zod **3.25.76**, with an affected range `<4.6.6`. Investigation confirmed that the SDKs use v3, which also accumulates errors for oversized arrays; this is not dismissed as a false positive. A Zod 4 override would break their declared v3 dependency ranges, and the upstream constrained-collection fix would not bound the SDKs' unbounded metadata arrays.

The repository now bounds remote responses before SDK parsing: decompressed bytes, JSON/JWT structure, total array entries and full network/body time. Official transport guards and SDK authentication remain in place. SDK/Zod versions and the independent PDS image are unchanged. See [the complete assessment and compatibility evidence](zod-advisory.md).

`bun run audit:dependencies` runs security tests and the raw audit, then applies one review for this advisory, exact Zod version and entire lockfile hash, expiring **2027-01-09**. New/changed/expired findings and scanner failures still fail. `bun run audit:raw` remains unfiltered and returns nonzero; a successful policy check is not an upstream fix or a clean raw audit. The mitigation is scoped to the current CLI entry points and must be re-reviewed for future integrations.

## GitHub security controls

- Dependabot vulnerability alerts: enabled and checked through the repository API.
- Automated dependency security fixes: enabled and checked through the API. Weekly version checks are configured for Bun, GitHub Actions and Compose; no automatic merging is enabled.
- Independent Gitleaks history and working-tree checks: supplied in CI, with full checkout history, read-only token permissions, SHA-pinned actions and no production credentials.
- GitHub secret scanning and push protection: enabled after publication and verified through the repository API. Both were unavailable while the repository was private. Independent Gitleaks checks remain active.
- Private vulnerability reporting: enabled after publication and verified through the repository API. **security@idun.org** remains the owner-confirmed monitored disclosure email in `SECURITY.md`. No vulnerability report was submitted as a test.

The repository was made public only after the release checks passed. No security-product purchase, organisation transfer or production change is included.

## Licensing review

Original work is AGPL-3.0-only as requested, with the complete GNU licence, SPDX/copyright notices, package metadata and contribution terms. The upstream PDS's independent MIT OR Apache-2.0 declaration/copyright and licence texts are copied unchanged from the pinned source revision under `LICENSES/upstream-pds`. SDK/dependency licences and supplied notices are inventoried separately by `bun run licenses`; installed-platform differences are documented. No upstream PDS source/image is relicensed or vendored.

## Release checklist

- [x] Complete source/history secret and sensitive-path scans; retain only this non-sensitive summary.
- [x] Verify custom-domain configuration, type/unit tests, container persistence/recovery and proxy configuration locally.
- [x] Investigate the advisory, mitigate current SDK inputs, and record a scoped, expiring review with regression coverage.
- [x] Confirm a monitored private disclosure address: security@idun.org.
- [x] Enable GitHub private reporting and verify the enabled state after publication.
- [x] Enable and verify GitHub secret scanning and push protection after publication.
- [x] Publish after the scoped mitigation, green CI and fresh secret scans.

## Functional validation

`bun install --frozen-lockfile`, type checking, eight Bun tests plus fourteen Node OAuth/security/policy tests, shell syntax checks, licence/SPDX coverage, generic environment exclusions and Caddy adaptation/validation all passed. Caddy was validated with a different example hostname and operator-selected upstream. The actual pinned PDS container suite passed registration/admin guards, invite persistence, encrypted cold backup, wrong-key/nonempty-target rejection, checksum restoration, encryption-failure restart and restored database/blob/credential startup. Test resources were cleaned up. No PDS image, SDK/Zod versions, production credentials or operational state were changed. Previously transitive transport helpers are declared directly at their existing versions, so the lockfile metadata changes without upgrading packages.

Production deployment, real social accounts, SMTP, operator-specific proxy trust and live external federation remain separate operator acceptance work in [acceptance.md](acceptance.md).

## Publication evidence

[CI run for e012b6b](https://github.com/idun-org/idun-pds/actions/runs/48548788119) passed all four jobs: type/unit tests, container/encrypted recovery, working-tree/full-history secret scans and the dependency policy with its explicit reviewed mitigation. Fresh Gitleaks scans included every fetched Git ref and all ten then-existing Actions workflow-log archives: no secrets found. Repository visibility and native security controls were checked through the GitHub API after publication. Dependabot alerts were not dismissed; the raw Zod finding remains visible as documented.
