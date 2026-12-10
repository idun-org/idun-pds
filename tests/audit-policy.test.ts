// SPDX-FileCopyrightText: 2026 Workshop Europa and contributors
// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { evaluateAudit, type DependencyException } from '../scripts/audit-dependencies.ts'

const exception: DependencyException = {
  advisory: 'GHSA-mrhx-c7xc-m3w5', package: 'zod', version: '3.25.76', lockfileSha256: 'reviewed-lock',
  reviewedAt: '2026-12-10', expiresAt: '2027-01-09', assessment: 'docs/zod-advisory.md'
}
const finding = { url: 'https://github.com/advisories/GHSA-mrhx-c7xc-m3w5' }
const review = (report: unknown, hash = 'reviewed-lock', version = '3.25.76', now = new Date('2026-12-10T12:00:00Z')) => evaluateAudit(report, [exception], hash, { zod: version }, now)

test('only accepts the one reviewed advisory on the reviewed installed graph before expiry', () => {
  assert.equal(review({ zod: [finding] }).accepted.length, 1)
  assert.equal(review({ zod: [finding] }, 'changed-lock').blocked.length, 1)
  assert.equal(review({ zod: [finding] }, 'reviewed-lock', '3.25.77').blocked.length, 1)
  assert.equal(review({ zod: [finding] }, 'reviewed-lock', '3.25.76', new Date('2027-01-09T00:00:00Z')).blocked.length, 1)
})

test('does not hide other advisories, packages or malformed audit failures', () => {
  assert.equal(review({ zod: [finding, { url: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc' }] }).blocked.length, 1)
  assert.equal(review({ another: [finding] }).blocked.length, 1)
  assert.throws(() => review({ zod: { error: 'network failure' } }))
  assert.throws(() => review({ zod: [{ error: 'unknown advisory' }] }))
  assert.throws(() => review(null))
  assert.deepEqual(review({}), { accepted: [], blocked: [] })
})
