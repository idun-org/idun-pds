// SPDX-FileCopyrightText: 2026 Workshop Europa and contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { createInterface } from 'node:readline/promises'
import { config, jsonRequest, secrets, validateHandle } from './lib.ts'

async function prompt(label: string, hidden = false): Promise<string> {
  if (!process.stdin.isTTY) throw new Error('Account credentials must be entered in an interactive terminal')
  if (!hidden) {
    const rl = createInterface({ input: process.stdin, output: process.stderr })
    try { return (await rl.question(label)).trim() } finally { rl.close() }
  }
  process.stderr.write(label)
  const previousRaw = process.stdin.isRaw
  process.stdin.setRawMode(true)
  process.stdin.resume()
  return new Promise((resolve, reject) => {
    let value = ''
    const finish = (error?: Error) => {
      process.stdin.off('data', receive)
      process.stdin.setRawMode(previousRaw)
      process.stdin.pause()
      process.stderr.write('\n')
      error ? reject(error) : resolve(value)
    }
    const receive = (chunk: Buffer) => {
      for (const char of chunk.toString()) {
        if (char === '\u0003') return finish(new Error('Cancelled'))
        if (char === '\r' || char === '\n') return finish()
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1)
        else if (char >= ' ') value += char
      }
    }
    process.stdin.on('data', receive)
  })
}

export function adminBase(value: string) {
  const url = new URL(value)
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Administrative access requires an HTTP loopback URL, locally or through SSH')
  }
  return url
}

async function main() {
  const [command, ...args] = process.argv.slice(2)
  const cfg = await config()
  const base = adminBase(process.env.PDS_ADMIN_URL || `http://127.0.0.1:${cfg.PDS_HOST_PORT || '2583'}`)
  const secret = await secrets()
  if (!secret.PDS_ADMIN_PASSWORD) throw new Error('Missing administrative credential')
  const request = async (nsid: string, body?: unknown, params?: Record<string, string>) => {
    const url = new URL(`/xrpc/${nsid}`, base)
    for (const [k, v] of Object.entries(params || {})) url.searchParams.set(k, v)
    return jsonRequest(url, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { authorization: `Basic ${Buffer.from(`admin:${secret.PDS_ADMIN_PASSWORD}`).toString('base64')}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
  }
  const did = () => {
    if (!/^did:plc:[a-z2-7]{24}$/.test(args[0] || '')) throw new Error('Expected a did:plc account identifier')
    return args[0]
  }
  const domains = cfg.PDS_SERVICE_HANDLE_DOMAINS.split(',')
  switch (command) {
    case 'create-invite': {
      const uses = Number(args[0] || 1)
      if (!Number.isInteger(uses) || uses < 1 || uses > 100) throw new Error('Uses must be 1–100')
      console.log(JSON.stringify(await request('com.atproto.server.createInviteCode', { useCount: uses }), null, 2))
      break
    }
    case 'create-account': {
      const handle = validateHandle(args[0] || '', domains)
      const email = await prompt('Email (unique for each account): ')
      const inviteCode = await prompt('Invite code: ', true)
      const password = await prompt('New account password: ', true)
      if (password.length < 12) throw new Error('Use a password of at least 12 characters')
      if (password !== await prompt('Repeat password: ', true)) throw new Error('Passwords do not match')
      const account = await jsonRequest(new URL('/xrpc/com.atproto.server.createAccount', base), {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ handle, email, inviteCode, password })
      })
      // Discard session tokens. Never print the complete createAccount response.
      if (!/^did:plc:/.test(account.did)) throw new Error('Unexpected DID method')
      console.log(JSON.stringify({ did: account.did, handle: account.handle }, null, 2))
      break
    }
    case 'list-accounts': {
      let cursor: string | undefined
      do {
        const page = await request('com.atproto.sync.listRepos', undefined, { limit: '100', ...(cursor ? { cursor } : {}) })
        for (const repo of page.repos) {
          const account = await request('com.atproto.admin.getAccountInfo', undefined, { did: repo.did })
          console.log(JSON.stringify({ did: account.did, handle: account.handle, active: repo.active, status: repo.status }))
        }
        cursor = page.cursor
      } while (cursor)
      break
    }
    case 'inspect-account': {
      const info = await request('com.atproto.admin.getAccountInfo', undefined, { did: did() })
      const status = await request('com.atproto.admin.getSubjectStatus', undefined, { did: did() })
      console.log(JSON.stringify({ did: info.did, handle: info.handle, indexedAt: info.indexedAt, deactivatedAt: info.deactivatedAt, status }, null, 2))
      break
    }
    case 'suspend-account':
    case 'unsuspend-account':
    case 'deactivate-account':
    case 'activate-account': {
      const subject = { $type: 'com.atproto.admin.defs#repoRef', did: did() }
      const status = command.includes('suspend') ? { takedown: { applied: command === 'suspend-account' } } : { deactivated: { applied: command === 'deactivate-account' } }
      await request('com.atproto.admin.updateSubjectStatus', { subject, ...status })
      console.log('Account status updated')
      break
    }
    case 'change-handle':
      await request('com.atproto.admin.updateAccountHandle', { did: did(), handle: validateHandle(args[1] || '', domains) })
      console.log('Handle updated. Verify DNS/HTTPS and the DID document before announcing it.')
      break
    default:
      throw new Error('Usage: bun run admin <create-invite|create-account|list-accounts|inspect-account|suspend-account|unsuspend-account|deactivate-account|activate-account|change-handle> [handle|did] [new-handle]')
  }
}

if (import.meta.main) main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
