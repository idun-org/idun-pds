// SPDX-FileCopyrightText: 2026 Workshop Europa and contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { root, sha256 } from './lib.ts'

export type DependencyException = {
  advisory: string
  package: string
  version: string
  lockfileSha256: string
  reviewedAt: string
  expiresAt: string
  assessment: string
}

export function evaluateAudit(report: unknown, exceptions: DependencyException[], lockfileHash: string, versions: Record<string, string>, now: Date) {
  if (!report || typeof report !== 'object' || Array.isArray(report)) throw new Error('Unrecognized dependency audit response')
  const accepted: string[] = []
  const blocked: string[] = []
  for (const [name, findings] of Object.entries(report)) {
    if (!Array.isArray(findings)) throw new Error('Unrecognized dependency audit findings')
    for (const finding of findings) {
      const advisory = typeof finding?.url === 'string' ? /^https:\/\/github\.com\/advisories\/(GHSA-[a-z0-9-]+)$/.exec(finding.url)?.[1] : undefined
      if (!advisory) throw new Error('Unrecognized advisory identifier')
      const exception = exceptions.find(item => item.advisory === advisory && item.package === name)
      const expiry = exception ? Date.parse(`${exception.expiresAt}T00:00:00Z`) : NaN
      if (!exception || exception.version !== versions[name] || exception.lockfileSha256 !== lockfileHash || !Number.isFinite(expiry) || now.getTime() >= expiry) {
        blocked.push(`${name}: ${advisory}`)
      } else accepted.push(`${advisory} (${name}@${exception.version}, mitigation review expires ${exception.expiresAt})`)
    }
  }
  return { accepted, blocked }
}

async function main() {
  const scan = spawnSync('bun', ['audit', '--json'], { cwd: root, encoding: 'utf8', timeout: 120_000, maxBuffer: 1024 * 1024 })
  if (scan.error || ![0, 1].includes(scan.status ?? -1)) throw new Error('Raw dependency audit could not complete')
  let report: unknown
  try { report = JSON.parse(scan.stdout) } catch { throw new Error('Raw dependency audit did not return valid JSON') }
  if (scan.status === 1 && report && typeof report === 'object' && !Object.keys(report).length) throw new Error('Raw dependency audit failed without advisory evidence')
  const policy = JSON.parse(await readFile(resolve(root, 'security/dependency-exceptions.json'), 'utf8'))
  if (policy.schemaVersion !== 1 || !Array.isArray(policy.exceptions)) throw new Error('Unrecognized dependency review policy')
  const require = createRequire(import.meta.url)
  const sdkRequire = createRequire(require.resolve('@atproto/api'))
  const versions = { zod: sdkRequire('zod/package.json').version }
  const result = evaluateAudit(report, policy.exceptions, await sha256(resolve(root, 'bun.lock')), versions, new Date())
  for (const accepted of result.accepted) console.log(`Reviewed mitigation: ${accepted}. The raw audit still reports this advisory.`)
  if (result.blocked.length) throw new Error(`Unreviewed dependency advisories: ${result.blocked.join(', ')}`)
  console.log(result.accepted.length ? 'Dependency policy passed with the documented mitigation; this is not a clean raw audit.' : 'Raw dependency audit passed with no findings.')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}
