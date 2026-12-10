// SPDX-FileCopyrightText: 2026 Workshop Europa and contributors
// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { Agent } from '@atproto/api'
import { createClient, createPublicAgent, scope } from '../examples/client.ts'
import { boundedSdkResponse, checkJsonBudget, createSdkFetch, sdkResponseLimits, SdkResponseLimitError } from '../examples/sdk-fetch.ts'

const require = createRequire(import.meta.url)
const sdkRequire = createRequire(require.resolve('@atproto/api'))
const zodPath = sdkRequire.resolve('zod')
const { z } = sdkRequire('zod')
const json = (body: unknown, headers: HeadersInit = {}) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json', ...headers } })
const transport = (handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) => Object.assign(handler, { preconnect: () => {} })
const metadata = {
  // The fake transport never contacts this public host. The real guard rejects
  // reserved example domains, so they cannot be used for SDK discovery fixtures.
  issuer: 'https://bsky.social',
  authorization_endpoint: 'https://bsky.social/oauth/authorize',
  token_endpoint: 'https://bsky.social/oauth/token',
  pushed_authorization_request_endpoint: 'https://bsky.social/oauth/par',
  response_types_supported: ['code'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  code_challenge_methods_supported: ['S256'],
  token_endpoint_auth_methods_supported: ['none'],
  dpop_signing_alg_values_supported: ['ES256'],
  client_id_metadata_document_supported: true,
  require_pushed_authorization_requests: true
}

function limited(error: unknown): boolean {
  while (error instanceof Error) {
    if (error instanceof SdkResponseLimitError) return true
    error = error.cause
  }
  return false
}

test('the SDK actually uses v3, which also walks oversized bounded arrays', () => {
  assert.equal(sdkRequire('zod/package.json').version, '3.25.76')
  assert.match(zodPath, /zod[/\\]index\.(cjs|js)$/)
  let visits = 0
  const element = z.preprocess((value: unknown) => {
    visits++
    return value
  }, z.string())
  const result = z.array(element).max(4).safeParse(Array(64).fill(0))
  assert.equal(result.success, false)
  assert.equal(visits, 64)
  assert.equal(result.error.issues.length, 65)
})

test('rejects the advisory payload before the SDK metadata parser sees it, even with a false MIME type', async () => {
  const client = createClient(transport(async () => json({ ...metadata, claims_supported: Array(100_000).fill(0) }, { 'content-type': 'text/plain' })))
  await assert.rejects(() => client.oauthResolver.getAuthorizationServerMetadata(metadata.issuer), limited)
})

test('bounds nested fan-out, total nodes, object width and depth independently of Zod', () => {
  assert.throws(() => checkJsonBudget(Array.from({ length: 8 }, () => Array(128).fill(0))), SdkResponseLimitError)
  assert.throws(() => checkJsonBudget(Object.fromEntries(Array.from({ length: 100 }, (_, i) => [i, Object.fromEntries(Array.from({ length: 100 }, (_, j) => [j, 0]))]))), SdkResponseLimitError)
  assert.throws(() => checkJsonBudget(Object.fromEntries(Array.from({ length: 129 }, (_, i) => [i, 0]))), SdkResponseLimitError)
  let nested: unknown = 0
  for (const _ of Array(34).keys()) nested = { nested }
  assert.throws(() => checkJsonBudget(nested), SdkResponseLimitError)
})

test('also bounds JWT header/claim arrays hidden inside encoded token responses', async () => {
  const segment = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const malicious = `${segment({ alg: 'ES256' })}.${segment({ amr: Array(10_000).fill(0) })}.synthetic`
  const unsigned = `${segment({ alg: 'none' })}.${segment({ amr: Array(10_000).fill(0) })}`
  const padded = malicious.split('.').map(part => part.padEnd(Math.ceil(part.length / 4) * 4, '=')).join('.')
  for (const token of [malicious, unsigned, padded]) {
    const fetch = createSdkFetch(transport(async () => json({ token_type: 'DPoP', access_token: token })))
    await assert.rejects(() => fetch('https://bsky.social/oauth/token', { redirect: 'error' }), SdkResponseLimitError)
  }
  const ordinary = `${segment({ alg: 'ES256' })}.${segment({ sub: 'did:plc:z72i7hdynmk6r22z27h6tvur', aud: ['https://bsky.social'], amr: ['pwd'] })}.synthetic`
  assert.doesNotThrow(() => checkJsonBudget({ token_type: 'DPoP', access_token: ordinary }))
})

test('limits actual decompressed/chunked bytes with missing or lying Content-Length and cancels the stream', async () => {
  for (const declared of [undefined, '1']) {
    let cancelled = false
    let chunks = 0
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunks++
        controller.enqueue(new Uint8Array(32 * 1024).fill(32))
      },
      cancel() { cancelled = true }
    })
    const headers: Record<string, string> = { 'content-encoding': 'gzip' }
    if (declared) headers['content-length'] = declared
    await assert.rejects(() => boundedSdkResponse(new Response(body, { headers }), AbortSignal.timeout(1000)), SdkResponseLimitError)
    assert.ok(cancelled)
    assert.ok(chunks <= sdkResponseLimits.bytes / (32 * 1024) + 2)
  }
})

test('aborts and cancels a stalled response body', async () => {
  let cancelled = false
  const body = new ReadableStream({ cancel() { cancelled = true } })
  await assert.rejects(() => boundedSdkResponse(new Response(body), AbortSignal.timeout(20)), { name: 'TimeoutError' })
  assert.ok(cancelled)
})

test('preserves DPoP challenge headers, status, JSON and clones on valid responses', async () => {
  const original = json({ error: 'use_dpop_nonce' }, { 'dpop-nonce': 'synthetic-nonce', 'www-authenticate': 'DPoP error="use_dpop_nonce"' })
  const challenge = new Response(original.body, { status: 401, headers: original.headers })
  const response = await boundedSdkResponse(challenge, AbortSignal.timeout(1000))
  assert.equal(response.status, 401)
  assert.equal(response.headers.get('dpop-nonce'), 'synthetic-nonce')
  assert.equal(response.headers.get('www-authenticate'), 'DPoP error="use_dpop_nonce"')
  assert.deepEqual(await response.clone().json(), { error: 'use_dpop_nonce' })
  assert.deepEqual(await response.json(), { error: 'use_dpop_nonce' })
})

test('official OAuth SDK still accepts ordinary discovery metadata and DID documents', async () => {
  const did = 'did:plc:z72i7hdynmk6r22z27h6tvur'
  const client = createClient(transport(async input => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (url.hostname === 'plc.directory') return json({
      '@context': ['https://www.w3.org/ns/did/v1'], id: did,
      alsoKnownAs: [],
      verificationMethod: [],
      service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: metadata.issuer }]
    })
    return json(metadata)
  }))
  const result = await client.oauthResolver.getAuthorizationServerMetadata(metadata.issuer)
  assert.equal(result.issuer, metadata.issuer)
  const identity = await client.identityResolver.resolve(did)
  assert.equal(identity.did, did)
})

test('official public Agent still reads profiles and feeds through the guarded transport', async () => {
  const did = 'did:plc:z72i7hdynmk6r22z27h6tvur'
  const agent = createPublicAgent(transport(async input => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    return url.pathname.endsWith('getProfile') ? json({ did, handle: 'bsky.app' }) : json({ feed: [] })
  }))
  assert.equal((await agent.getProfile({ actor: did })).data.did, did)
  assert.deepEqual((await agent.getAuthorFeed({ actor: did, limit: 5 })).data.feed, [])
})

test('official OAuth round trip preserves PKCE, state, issuer binding, DPoP nonce retry and post writes', async () => {
  const did = 'did:plc:z72i7hdynmk6r22z27h6tvur'
  let par: URLSearchParams | undefined
  let nonceRetries = 0
  let postWrites = 0
  const client = createClient(transport(async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init)
    const url = new URL(request.url)
    if (url.hostname === 'plc.directory') return json({
      '@context': ['https://www.w3.org/ns/did/v1'], id: did, alsoKnownAs: [], verificationMethod: [],
      service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: metadata.issuer }]
    })
    if (url.pathname === '/.well-known/oauth-protected-resource') return json({ resource: metadata.issuer, authorization_servers: [metadata.issuer] })
    if (url.pathname === '/.well-known/oauth-authorization-server') return json(metadata)
    const proof = request.headers.get('dpop')
    assert.ok(proof)
    const claims = JSON.parse(Buffer.from(proof.split('.')[1], 'base64url').toString())
    assert.equal(claims.htu, `${url.origin}${url.pathname}`)
    assert.equal(claims.htm, request.method)
    if (url.pathname === '/oauth/par') {
      if (!claims.nonce) {
        nonceRetries++
        return new Response(JSON.stringify({ error: 'use_dpop_nonce' }), { status: 400, headers: { 'content-type': 'application/json', 'dpop-nonce': 'synthetic-server-nonce' } })
      }
      assert.equal(claims.nonce, 'synthetic-server-nonce')
      par = new URLSearchParams(await request.text())
      assert.equal(par.get('scope'), scope)
      assert.equal(par.get('code_challenge_method'), 'S256')
      return json({ request_uri: 'urn:ietf:params:oauth:request_uri:synthetic', expires_in: 60 })
    }
    if (url.pathname === '/oauth/token') {
      const body = new URLSearchParams(await request.text())
      assert.equal(body.get('grant_type'), 'authorization_code')
      const challenge = createHash('sha256').update(body.get('code_verifier')!).digest('base64url')
      assert.equal(challenge, par!.get('code_challenge'))
      return json({ access_token: 'synthetic-access-token', token_type: 'DPoP', sub: did, scope, expires_in: 300 })
    }
    assert.equal(url.pathname, '/xrpc/com.atproto.repo.createRecord')
    assert.equal(request.headers.get('authorization'), 'DPoP synthetic-access-token')
    const record = await request.json()
    assert.equal(record.repo, did)
    assert.equal(record.collection, 'app.bsky.feed.post')
    assert.equal(record.record.text, 'Synthetic local fixture only')
    postWrites++
    return json({ uri: `at://${did}/app.bsky.feed.post/synthetic`, cid: 'bafyreie5cvn4g3eb6bfbkbwfhix2htdpswfyxdhja4rh5fxujodyhqojsm' })
  }))
  const authorization = await client.authorize(did, { scope })
  assert.equal(authorization.origin, metadata.issuer)
  assert.equal(nonceRetries, 1)
  assert.ok(par)
  assert.ok(par.get('state'))
  await assert.rejects(() => client.callback(new URLSearchParams({ state: 'wrong-state', iss: metadata.issuer, code: 'synthetic-code' })))
  const { session } = await client.callback(new URLSearchParams({ state: par.get('state')!, iss: metadata.issuer, code: 'synthetic-code' }))
  assert.equal(session.did, did)
  const agent = new Agent(session)
  await agent.com.atproto.repo.createRecord({ repo: did, collection: 'app.bsky.feed.post', record: { $type: 'app.bsky.feed.post', text: 'Synthetic local fixture only', createdAt: new Date().toISOString() } })
  assert.equal(postWrites, 1)
})

test('the real official dispatcher still blocks private destinations and insecure schemes', async () => {
  const fetch = createSdkFetch()
  await assert.rejects(() => fetch('https://127.0.0.1/', { redirect: 'error' }), (error: unknown) => error instanceof Error && error.cause instanceof Error && /non-unicast/.test(error.cause.message))
  await assert.rejects(() => fetch('http://pds.example.org/', { redirect: 'error' }))
})
