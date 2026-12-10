// SPDX-FileCopyrightText: 2026 Workshop Europa and contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { copyFile, mkdir, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { root } from './lib.ts'

// Inventories the installed graph, including aliased and nested dependencies.
// Run on a clean frozen install; platform-specific optional packages vary by host.
const seen = new Set<string>()
const packages = new Map<string, { name: string, version: string, license: string, files: string[] }>()
const destination = join(root, 'LICENSES', 'dependencies')

async function visit(directory: string) {
  const entries = await readdir(directory, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    const path = join(directory, entry.name)
    if (entry.name.startsWith('@')) {
      await visit(path)
      continue
    }
    const resolved = await realpath(path)
    if (seen.has(resolved)) continue
    seen.add(resolved)
    const manifest = JSON.parse(await readFile(join(resolved, 'package.json'), 'utf8'))
    const key = `${manifest.name}@${manifest.version}`
    const slug = key.replace(/[^a-zA-Z0-9._-]/g, '_')
    const files: string[] = []
    for (const file of await readdir(resolved, { withFileTypes: true })) {
      if (!file.isFile() || !(/^(licen[sc]e|notice|copying)([._-]|$)/i.test(file.name) || /third[-_ ]?party.*notice/i.test(file.name))) continue
      await mkdir(join(destination, slug), { recursive: true })
      await copyFile(join(resolved, file.name), join(destination, slug, file.name))
      files.push(`LICENSES/dependencies/${slug}/${file.name}`)
    }
    packages.set(key, { name: manifest.name, version: manifest.version, license: manifest.license || 'Not declared — review required', files })
    await visit(join(resolved, 'node_modules'))
  }
}

await rm(destination, { recursive: true, force: true })
await visit(join(root, 'node_modules'))
const rows = [...packages.values()].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
const header = `# Third-party notices

Original idun-pds work is AGPL-3.0-only. This does not relicense dependencies or the upstream PDS image. No upstream PDS source is vendored.

## Official PDS

The pinned official image remains independently licensed under upstream's MIT OR Apache-2.0 terms. Copyright (c) 2022–2024 Bluesky PBC, and Contributors. Unchanged copies of upstream's declaration and licence texts from the pinned source revision are in [LICENSES/upstream-pds](LICENSES/upstream-pds). The image includes further components with their own notices; retain the image's supplied notices when redistributing it.

## Installed SDK and tooling dependencies

Generated from the frozen installed dependency graph by \`bun run licenses\`. Platform-specific optional packages vary by host. The Bun lockfile remains the version/integrity authority for other platforms. Full supplied licence/notice files are preserved under \`LICENSES/dependencies\`; the table reports each package's declared licence, not a relicensing decision. Review packages without supplied notices before redistributing their code.

| Package | Version | Declared licence | Supplied notices |
| --- | --- | --- | --- |
`
const table = rows.map(pkg => `| [${pkg.name}](https://www.npmjs.com/package/${pkg.name}/v/${pkg.version}) | ${pkg.version} | ${pkg.license} | ${pkg.files.length ? pkg.files.map((file, index) => `[${index + 1}](${file})`).join(', ') : 'None shipped at package root'} |`).join('\n')
await writeFile(join(root, 'THIRD_PARTY_NOTICES.md'), `${header}${table}\n
## External operator/CI tools

Docker/Compose, Caddy, Bun, Node.js, tar, age and Gitleaks are installed or fetched independently, not relicensed or vendored by this project. Their own distributions contain their applicable notices. Relevant upstream projects: [Docker](https://github.com/docker), [Caddy](https://github.com/caddyserver/caddy), [Bun](https://github.com/oven-sh/bun), [Node.js](https://github.com/nodejs/node), [age](https://github.com/FiloSottile/age), [Gitleaks](https://github.com/gitleaks/gitleaks). GitHub Actions referenced in CI retain their source repositories' licences.\n`)
console.log(`Recorded ${rows.length} installed packages and preserved their supplied notices`)
