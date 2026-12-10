// SPDX-FileCopyrightText: 2026 Workshop Europa and contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Agent } from '@atproto/api'
import { NodeOAuthClient, buildAtprotoLoopbackClientMetadata, type NodeSavedSession, type NodeSavedState } from '@atproto/oauth-client-node'
import { createServer } from 'node:http'
import { AtprotoHandleResolverNode } from '@atproto-labs/handle-resolver-node'
import { createSdkFetch } from './sdk-fetch.ts'

export const scope = 'atproto repo:app.bsky.feed.post?action=create'
export const redirectUri = 'http://127.0.0.1:19876/callback'

export function createPublicAgent(transport?: typeof globalThis.fetch) {
  return new Agent({ service: 'https://public.api.bsky.app', fetch: createSdkFetch(transport) })
}

export function createClient(transport?: typeof globalThis.fetch) {
  // Deliberately ephemeral. Never serialize these tokens to logs or source files.
  const states = new Map<string, NodeSavedState>()
  const sessions = new Map<string, NodeSavedSession>()
  const fetch = createSdkFetch(transport)
  return new NodeOAuthClient({
    fetch,
    // Use this same protected transport for HTTP handle fallback too, avoiding
    // two nested Undici dispatchers. DNS TXT resolution stays upstream-owned.
    handleResolver: new AtprotoHandleResolverNode({ safeFetch: fetch }),
    clientMetadata: buildAtprotoLoopbackClientMetadata({ scope, redirect_uris: [redirectUri] }),
    stateStore: {
      async get(key) { return states.get(key) },
      async set(key, value) { states.set(key, value) },
      async del(key) { states.delete(key) }
    },
    sessionStore: {
      async get(key) { return sessions.get(key) },
      async set(key, value) { sessions.set(key, value) },
      async del(key) { sessions.delete(key) }
    }
  })
}

export function discoverPds(doc: { id: string, service?: { id: string, type: string | string[], serviceEndpoint: unknown }[] }) {
  const service = doc.service?.find(service =>
    (service.id === '#atproto_pds' || service.id === `${doc.id}#atproto_pds`) && service.type === 'AtprotoPersonalDataServer'
  )
  if (!service || typeof service.serviceEndpoint !== 'string') throw new Error('DID document has no PDS service')
  const url = new URL(service.serviceEndpoint)
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('PDS discovery requires HTTPS')
  return url.origin
}

export async function resolveAccount(client: NodeOAuthClient, handle: string, expectedPds?: string) {
  const identity = await client.identityResolver.resolve(handle, { noCache: true, signal: AbortSignal.timeout(30_000) })
  if (identity.handle !== handle || !identity.didDoc.alsoKnownAs?.includes(`at://${handle}`)) throw new Error('Handle and DID do not resolve bidirectionally')
  const pds = discoverPds(identity.didDoc)
  if (expectedPds && pds !== new URL(expectedPds).origin) throw new Error('Account is hosted at an unexpected PDS')
  return { did: identity.did, handle: identity.handle, pds }
}

export async function login(client: NodeOAuthClient, handle: string, expectedDid: string) {
  let settle: (params: URLSearchParams) => void
  let fail: (error: Error) => void
  const callback = new Promise<URLSearchParams>((resolve, reject) => {
    settle = resolve
    fail = reject
  })
  const server = createServer((req, res) => {
    const url = new URL(req.url || '/', redirectUri)
    // Authorization response is processed only by the SDK, including state and issuer checks.
    if (url.pathname !== '/callback' || req.method !== 'GET') {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
    res.end('Return to the terminal to see whether authorization succeeded. You can close this tab.')
    settle(url.searchParams)
  })
  const timeout = setTimeout(() => fail(new Error('OAuth authorization timed out')), 5 * 60_000)
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(19876, '127.0.0.1', resolve)
    })
    const authorization = await client.authorize(handle, { scope })
    // This URL is an authorization request, never a token or callback URL.
    console.log(`Open this URL in your browser to authenticate:\n${authorization}`)
    const { session } = await client.callback(await callback)
    if (session.did !== expectedDid) throw new Error('The authenticated account differs from the requested account')
    return new Agent(session)
  } finally {
    clearTimeout(timeout)
    server.close()
  }
}
