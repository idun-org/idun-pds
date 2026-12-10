# Changelog

## Unreleased

- Publish the repository after the scoped SDK mitigation and release checks; enable GitHub secret scanning, push protection and private vulnerability reporting.

- Mitigate Zod error amplification at SDK response boundaries without upgrading or patching the SDKs/Zod: bound decompressed bytes, JSON/JWT structure and network/body time, preserving upstream SSRF and OAuth controls.
- Add adversarial and official-SDK OAuth compatibility tests, plus a single lockfile-pinned, expiring mitigation review; raw audit output remains available and other findings fail CI.

- License original project code, tooling, examples, documentation and configuration under AGPL-3.0-only, with SPDX notices and preserved upstream licensing.
- Replace Idun-specific deployment/verifier assumptions with operator configuration; retain Idun's public domains as an optional example.
- Make the Caddy hostname/upstream and optional shared-proxy network/alias configurable; default operational timers to conventional Compose.
- Add contributor/security guidance, issue templates, dependency licence notices and release-audit documentation.
- Add CI for functional/container tests, history/working-tree secret scans and dependency audits; configure Dependabot.
- Expand exclusions for credentials, databases, repositories, blobs, backups, logs and infrastructure state.
- Record the upstream Zod advisory and disclosure/security-feature review; follow-up adds the tested SDK input mitigation. No production service change is included.

## 0.1.0 — 2026-12-10

Initial deployment toolkit: pinned official PDS image, invite-only administration, multi-domain handles, persistent state, encrypted cold backup/restore, health/disk checks, Caddy/Risved deployment instructions and a public-read/OAuth publishing example. Local tests passed; real-account federation and production acceptance remained unverified.
