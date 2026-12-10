// SPDX-FileCopyrightText: 2026 Workshop Europa and contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, test } from 'bun:test'
import { adminBase } from '../scripts/admin.ts'
import { parseEnv, serviceUrl, validateHandle } from '../scripts/lib.ts'
import { validateArchivePaths } from '../scripts/recovery.ts'
import { discoverPds } from '../examples/client.ts'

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
})

describe('OAuth integration boundaries', () => {
  test('discovers the typed PDS endpoint', () => {
    expect(discoverPds({ id: 'did:plc:test', service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: 'https://pds.example.org' }] })).toBe('https://pds.example.org')
    expect(() => discoverPds({ id: 'did:plc:test', service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: 'http://pds.example.org' }] })).toThrow()
  })
})
