// SPDX-FileCopyrightText: 2026 Workshop Europa and contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { resolveTxt } from 'node:dns/promises'
import { createClient, resolveAccount } from '../examples/client.ts'
import { boundedResponseText, config, responseBodyLimits, serviceUrl } from './lib.ts'

try {
  const handles = process.argv.slice(2)
  if (!handles.length) throw new Error('Provide one or more handles without @')
  const expectedPds = serviceUrl((await config()).PDS_HOSTNAME)
  const client = createClient()
  const dids = new Set<string>()
  for (const handle of handles) {
    const account = await resolveAccount(client, handle, expectedPds)
    if (!/^did:plc:[a-z2-7]{24}$/.test(account.did)) throw new Error('Expected a valid did:plc')
    if (dids.has(account.did)) throw new Error('Test accounts must have independent DIDs')
    dids.add(account.did)
    const records = await resolveTxt(`_atproto.${handle}`).catch(() => [])
    const txt = records.map(parts => parts.join('')).filter(value => value.startsWith('did='))
    if (txt.length && (txt.length !== 1 || txt[0] !== `did=${account.did}`)) throw new Error('Conflicting DNS handle record')
    if (process.env.VERIFY_HTTPS === '1') {
      const response = await fetch(`https://${handle}/.well-known/atproto-did`, { redirect: 'error', signal: AbortSignal.timeout(10_000) })
      if (!response.ok || (await boundedResponseText(response, responseBodyLimits.identity)).trim() !== account.did) throw new Error('HTTPS handle verification failed')
    }
    console.log(JSON.stringify({ ...account, dnsTxt: txt.length ? 'verified' : 'not configured (SDK resolved via HTTPS)' }))
  }
} catch {
  console.error('Identity verification failed: check independent DIDs, DNS/HTTPS, DID aliases and the PDS service endpoint')
  process.exitCode = 1
}
