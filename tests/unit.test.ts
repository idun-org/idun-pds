import { describe, expect, test } from 'bun:test'
import { adminBase } from '../scripts/admin.ts'
import { parseEnv, validateHandle } from '../scripts/lib.ts'
import { validateArchivePaths } from '../scripts/recovery.ts'
import { discoverPds } from '../examples/client.ts'

describe('administrative guardrails', () => {
  const domains = ['.idun.org', '.vionio.com', '.indlaeg.dk']
  test('allows independent branded handles', () => {
    for (const domain of domains) expect(validateHandle(`alfred${domain}`, domains)).toBe(`alfred${domain}`)
  })
  test('rejects reserved, nested and unconfirmed namespaces', () => {
    for (const handle of ['pds.idun.org', 'www.vionio.com', 'auth.indlaeg.dk', 'a.b.idun.org', 'alfred.inlagg.se', 'alfred.idun.org.evil.test', 'ALFRED.idun.org', '-alfred.idun.org']) {
      expect(() => validateHandle(handle, domains)).toThrow()
    }
  })
  test('never transmits admin credentials to a public or injected URL', () => {
    expect(adminBase('http://127.0.0.1:2583').port).toBe('2583')
    for (const url of ['https://pds.idun.org', 'http://127.0.0.1.evil.test', 'http://user:pass@127.0.0.1', 'http://127.0.0.1/redirect', 'http://127.0.0.1/?target=evil']) {
      expect(() => adminBase(url)).toThrow()
    }
  })
  test('treats environment values literally without executing shell syntax', () => {
    expect(parseEnv('# comment\nPDS_ADMIN_PASSWORD=a$`b\n')).toEqual({ PDS_ADMIN_PASSWORD: 'a$`b' })
    expect(() => parseEnv('export SECRET=value')).toThrow()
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
    expect(discoverPds({ id: 'did:plc:test', service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: 'https://pds.idun.org' }] })).toBe('https://pds.idun.org')
    expect(() => discoverPds({ id: 'did:plc:test', service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: 'http://pds.idun.org' }] })).toThrow()
  })
})
