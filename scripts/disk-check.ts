// SPDX-FileCopyrightText: 2026 Workshop Europa and contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { config, containerId, run } from './lib.ts'

try {
  const cfg = await config()
  const threshold = Number(cfg.DISK_WARN_PERCENT || 80)
  if (!Number.isInteger(threshold) || threshold < 1 || threshold > 99) throw new Error('Disk threshold must be 1–99')
  const text = await run('docker', ['exec', await containerId(), 'df', '-P', '/pds'])
  const used = Number(text.split('\n').at(-1)?.match(/\s(\d+)%\s/)?.[1])
  if (!Number.isFinite(used)) throw new Error('Could not read persistent storage utilization')
  console.log(`Persistent storage filesystem: ${used}% used (threshold ${threshold}%)`)
  if (used >= threshold) process.exitCode = 1
} catch (error) {
  console.error((error as Error).message)
  process.exitCode = 1
}
