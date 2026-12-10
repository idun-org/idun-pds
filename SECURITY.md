# Security policy

## Private disclosure

Do **not** open public issues or pull requests for vulnerabilities or post secrets in discussions.

Email **[security@idun.org](mailto:security@idun.org)** for private vulnerability reports. This is the owner-confirmed monitored disclosure address for this project. Include a short non-sensitive subject and keep vulnerability details out of public issues.

After public release, [GitHub private vulnerability reporting](https://github.com/idun-org/idun-pds/security/advisories/new) may also be used once maintainers enable and verify it. The repository is currently private and GitHub's reporting endpoint is unavailable in this state; email remains the private reporting route.

Provide a concise description, affected revision/image, impact, safe reproduction steps and suggested mitigation. Use synthetic data and redact credentials and account contents. Do not probe a production Idun PDS or any independently operated server without its operator's authorization. No response-time commitment or bounty is offered by this policy.

## Supported scope

The initial 0.1.x toolkit is under active preparation, without a production security certification or general availability commitment. Report vulnerabilities in its deployment configuration, administrative tooling, backup/restore or integration examples privately. Upstream PDS/SDK vulnerabilities should also be reported through the relevant upstream project's policy; this project does not fork or relicense those components.

The raw audit still reports a Zod advisory inherited from the official SDKs. Its exposure in these CLI tools is mitigated by response resource bounds before SDK parsing, with a graph-pinned review expiring 2027-01-09. See [the assessment](docs/zod-advisory.md). This is not an upstream package fix or a claim about the independent PDS image. Future SDK entry points must preserve and re-review the guard.

## Operator responsibilities

- Generate unique credentials and PLC/JWT/DPoP keys. Keep secret files mode `0600`, outside Git, and protect Docker/host access.
- Use HTTPS, restricted administrative paths, invite-only registration, upstream rate limits and narrowly scoped proxy trust.
- Keep complete encrypted backups with off-host recovery custody and test restoration. Protect plaintext staging and restored configurations.
- Public AT Protocol records are replicated. Never put government identity data, private internal IDs, private messages or non-public personal information in public repositories.
- Track upstream PDS, SDK, runtime and image advisories. Review updates and run the complete recovery suite before changing production.

## Accidental secret exposure

1. Revoke/rotate exposed credentials immediately through the relevant provider; deleting a file or making a repository private does not undo exposure.
2. Identify affected files, branches, tags, releases, Actions logs/artifacts and clones without repeating secret values in issues or reports.
3. Coordinate a reviewed history-removal plan with maintainers, rewrite affected refs if required, invalidate cached artifacts, and tell collaborators how to replace contaminated clones. Do not rewrite shared history casually.
4. For PLC/signing material, follow supported upstream key/recovery procedures. Do not regenerate deployment keys blindly or break existing account control while rotating them.
5. Re-run history/working-tree scans and verify replacement credentials before publication. Keep the incident record private.

The `.gitignore` and automated checks reduce risk but do not protect files already tracked, copied outside Git or disclosed through logs.
