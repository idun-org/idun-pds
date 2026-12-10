# Contributing

idun-pds is maintained under Workshop Europa's Idun project and is intended for independently operated AT Protocol services. Contributions must keep deployment portable, preserve account portability and use the unmodified official PDS unless an upstream change is unavoidable and justified.

## Before opening an issue

Read the README and the relevant deployment, domain or recovery guide. Search existing issues. Use the bug or feature template for public discussion, and [SECURITY.md](SECURITY.md) for private vulnerability reports. Never attach credentials, invitation codes, account exports, database files, blobs, backups or unredacted logs.

## Development

Use Bun 1.4+, Node 24+, Docker/Compose 2.30+, tar and age/age-keygen. Install with `bun install --frozen-lockfile`. Run:

```sh
bun run check
bun run test
bun run test:container
bun run audit:dependencies
bun run licenses
```

The container test uses disposable local state and must never target a production volume. CI separates functional tests, dependency auditing and secret scans so an outstanding advisory remains visible. Check [the security audit](docs/security-audit.md) and [Zod mitigation review](docs/zod-advisory.md). Do not use blanket ignores, incompatible major overrides or renew an exception without evidence. The review is locked to the complete dependency graph and expires; a lockfile change requires renewed assessment. `bun run audit:raw` always shows the unfiltered scanner result.

For secret checks, install the pinned Gitleaks version recorded in the CI workflow, then run `gitleaks git . --log-opts='--all --full-history' --redact` and `gitleaks dir . --redact`. Reports, if requested, belong outside the checkout or under ignored `.audit/`. The scanner excludes installed dependencies and Git object storage from the directory pass; the Git pass examines all branches/tags. Pattern scanning does not guarantee that every secret or sensitive record has been detected.

## Pull requests

- Keep changes focused and explain the problem, resulting behavior and validation.
- Preserve existing production defaults unless a migration is documented. Never silently change credentials, the volume name, the canonical hostname or invite-only registration.
- Use TypeScript without statement semicolons and Bash wrappers with strict error handling. Any future UI uses Svelte 5 runes, semantic markup, current event attributes and no Tailwind.
- Add meaningful regression coverage when behavior changes. Documentation-only fixes do not need new tests.
- Use reserved example domains in generic documentation. Keep Idun choices in explicitly optional examples. Do not put personal workstation paths or operational logs in public documentation.
- Preserve SPDX/copyright notices. Regenerate dependency notices when changing the dependency graph; review the resulting licences, lockfile and relevant upstream notices.
- Image upgrades must update both `compose.yaml` and the recovery image pin in `scripts/lib.ts`, follow upstream guidance and pass a cold recovery drill. Never auto-merge deployment or dependency changes.

## Licence and conduct

By submitting original contributions, you provide them under **AGPL-3.0-only**, retaining your copyright and existing applicable notices. Do not contribute code or assets you cannot license on these terms. Third-party components retain their own licences and notices; do not relabel the PDS or its image as AGPL.

Be respectful, explain technical disagreements and protect people's private information. Optional identity-provider, provisioning and migration features belong behind supported API boundaries and must not make an independent PDS depend on Idun's hosted service.
