// SPDX-FileCopyrightText: 2026 Workshop Europa and contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, test } from 'bun:test'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { adminBase } from '../scripts/admin.ts'
import { parseEnv, serviceUrl, validateHandle } from '../scripts/lib.ts'
import { inspectArchive, restoreLimits, validateArchivePaths } from '../scripts/recovery.ts'
import { discoverPds } from '../examples/client.ts'

function tarOctal(header: Buffer, value: number, offset: number, length: number) {
  header.write(value.toString(8).padStart(length - 1, '0'), offset, length - 1, 'ascii')
  header[offset + length - 1] = 0
}

type TestTarType = '0' | '2' | '5' | 'L'

function tarHeader(name: string, size: number, type: TestTarType) {
  const header = Buffer.alloc(512)
  header.write(name, 0, 100, 'utf8')
  tarOctal(header, type === '5' ? 0o700 : 0o600, 100, 8)
  tarOctal(header, 0, 108, 8)
  tarOctal(header, 0, 116, 8)
  tarOctal(header, size, 124, 12)
  tarOctal(header, 0, 136, 12)
  header.fill(32, 148, 156)
  header[156] = type.charCodeAt(0)
  header.write('ustar\0', 257, 6, 'ascii')
  header.write('00', 263, 2, 'ascii')
  const checksum = header.reduce((sum, byte) => sum + byte, 0)
  header.write(checksum.toString(8).padStart(6, '0'), 148, 6, 'ascii')
  header[154] = 0
  header[155] = 32
  return header
}

function compressedTar(entries: Array<{ name: string, type?: TestTarType, content?: string }>) {
  const parts: Buffer[] = []
  for (const entry of entries) {
    const content = Buffer.from(entry.content ?? '')
    parts.push(tarHeader(entry.name, content.length, entry.type ?? '0'), content)
    if (content.length % 512) parts.push(Buffer.alloc(512 - content.length % 512))
  }
  parts.push(Buffer.alloc(1024))
  return gzipSync(Buffer.concat(parts))
}

async function withArchive(entries: Array<{ name: string, type?: TestTarType, content?: string }>, inspect: (path: string) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'idun-pds-unit-'))
  const path = join(directory, 'backup.tar.gz')
  try {
    await writeFile(path, compressedTar(entries))
    await inspect(path)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

describe('administrative guardrails', () => {
  const domains = ['.example.org', '.example.net', '.example.com']
  test('allows independent branded handles', () => {
    for (const domain of domains) expect(validateHandle(`alfred${domain}`, domains)).toBe(`alfred${domain}`)
  })
  test('rejects reserved, nested and unconfirmed namespaces', () => {
    for (const handle of ['pds.example.org', 'www.example.net', 'auth.example.com', 'a.b.example.org', 'alfred.unconfirmed.example', 'alfred.example.org.evil.test', 'ALFRED.example.org', '-alfred.example.org']) {
      expect(() => validateHandle(handle, domains)).toThrow()
    }
  })
  test('never transmits admin credentials to a public or injected URL', () => {
    expect(adminBase('http://127.0.0.1:2583').port).toBe('2583')
    for (const url of ['https://pds.example.org', 'http://127.0.0.1.evil.test', 'http://user:pass@127.0.0.1', 'http://127.0.0.1/redirect', 'http://127.0.0.1/?target=evil']) {
      expect(() => adminBase(url)).toThrow()
    }
  })
  test('treats environment values literally without executing shell syntax', () => {
    expect(parseEnv('# comment\nPDS_ADMIN_PASSWORD=a$`b\n')).toEqual({ PDS_ADMIN_PASSWORD: 'a$`b' })
    expect(() => parseEnv('export SECRET=value')).toThrow()
  })
  test('derives independent PDS origins from operator configuration', () => {
    expect(serviceUrl('pds.example.org')).toBe('https://pds.example.org')
    expect(serviceUrl('social.example.net')).toBe('https://social.example.net')
    for (const host of ['', 'https://pds.example.org', 'pds.example.org/path', 'pds.example.org:443', 'user@pds.example.org', 'pds.example.org?redirect=other']) {
      expect(() => serviceUrl(host)).toThrow()
    }
  })
})

describe('recovery archive validation', () => {
  test('accepts complete state and config paths', () => {
    expect(() => validateArchivePaths(['./', './data/account.sqlite', './data/actors/did-plc/store.sqlite', './config/.env.secrets', './manifest.json'])).not.toThrow()
  })
  test('rejects traversal, absolute and unrelated paths before extraction', () => {
    for (const path of ['../.ssh/id', '/etc/passwd', './data/../../etc/passwd', './config\\..\\secret', './something-else']) {
      expect(() => validateArchivePaths([path])).toThrow()
    }
  })
  test('streams ordinary backup headers within configured resource limits', async () => {
    const limits = { ...restoreLimits({}), maxExpandedBytes: 1024, maxFileBytes: 512, maxEntries: 10, maxPathBytes: 256, maxMetadataBytes: 4096, maxManifestBytes: 128 }
    const longPath = `./data/${'a'.repeat(110)}`
    await withArchive([
      { name: './', type: '5' },
      { name: './data/', type: '5' },
      { name: './data/account.sqlite', content: 'database' },
      { name: '././@LongLink', type: 'L', content: `${longPath}\0` },
      { name: './data/placeholder', content: 'x' },
      { name: './config/', type: '5' },
      { name: './config/.env', content: 'PDS_HOSTNAME=pds.example\n' },
      { name: './manifest.json', content: '{}' },
    ], async path => {
      await expect(inspectArchive(path, limits, new AbortController().signal)).resolves.toMatchObject({ entries: 6, files: 4, expandedBytes: 36 })
    })
  })
  test('rejects archive resource abuse before extraction', async () => {
    const base = { ...restoreLimits({}), maxExpandedBytes: 128, maxFileBytes: 64, maxEntries: 4, maxPathBytes: 32, maxMetadataBytes: 1024, maxManifestBytes: 32 }
    const cases: Array<{ entries: Array<{ name: string, type?: TestTarType, content?: string }>, limits?: typeof base }> = [
      { entries: [{ name: './data/oversized', content: 'x'.repeat(65) }, { name: './manifest.json', content: '{}' }] },
      { entries: [{ name: './data/a' }, { name: './data/b' }, { name: './data/c' }, { name: './data/d' }, { name: './manifest.json', content: '{}' }] },
      { entries: [{ name: './data/path-is-longer-than-the-limit', content: 'x' }, { name: './manifest.json', content: '{}' }] },
      { entries: [{ name: './data/link', type: '2' }, { name: './manifest.json', content: '{}' }] },
      { entries: [{ name: './data/a', content: 'x'.repeat(64) }, { name: './data/b', content: 'x'.repeat(64) }, { name: './manifest.json', content: '{}' }], limits: { ...base, maxEntries: 5 } },
    ]
    for (const candidate of cases) {
      await withArchive(candidate.entries, async path => {
        await expect(inspectArchive(path, candidate.limits ?? base, new AbortController().signal)).rejects.toThrow()
      })
    }
  })
})

describe('OAuth integration boundaries', () => {
  test('discovers the typed PDS endpoint', () => {
    expect(discoverPds({ id: 'did:plc:test', service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: 'https://pds.example.org' }] })).toBe('https://pds.example.org')
    expect(() => discoverPds({ id: 'did:plc:test', service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: 'http://pds.example.org' }] })).toThrow()
  })
})
