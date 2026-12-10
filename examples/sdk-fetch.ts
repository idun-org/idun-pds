// SPDX-FileCopyrightText: 2026 Workshop Europa and contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { createSafeFetch } from '@atproto-labs/fetch-node'

// Resource policy for this toolkit's JSON-only CLI examples, not the PDS image.
export const sdkResponseLimits = Object.freeze({
  bytes: 256 * 1024,
  depth: 32,
  nodes: 4096,
  arrayLength: 128,
  arrayItems: 512,
  objectKeys: 128,
  timeoutMs: 10_000
})

export class SdkResponseLimitError extends Error {
  constructor() {
    // Never include response data, request URLs, tokens or headers.
    super('SDK response exceeded the toolkit resource limits')
    this.name = 'SdkResponseLimitError'
  }
}

export function checkJsonBudget(value: unknown) {
  const pending = [{ value, depth: 0 }]
  let nodes = 0
  let arrayItems = 0
  let decodedBytes = 0
  while (pending.length) {
    const item = pending.pop()!
    if (++nodes > sdkResponseLimits.nodes || item.depth > sdkResponseLimits.depth) throw new SdkResponseLimitError()
    // The SDK can decode signed (three-part) and unsigned (two-part) JWTs and
    // validate their header/claims with Zod. Include padded base64url too.
    // Count those decoded JSON containers too, using the same shared budget.
    if (typeof item.value === 'string' && /^[A-Za-z0-9_=-]+\.[A-Za-z0-9_=-]+(?:\.[A-Za-z0-9_=-]*)?$/.test(item.value)) {
      for (const segment of item.value.split('.').slice(0, 2)) {
        const decoded = Buffer.from(segment, 'base64url')
        decodedBytes += decoded.byteLength
        if (decodedBytes > sdkResponseLimits.bytes) throw new SdkResponseLimitError()
        const text = decoded.toString('utf8').trimStart()
        if (!text.startsWith('{') && !text.startsWith('[')) continue
        let value: unknown
        try { value = JSON.parse(text) } catch { continue }
        pending.push({ value, depth: item.depth + 1 })
      }
    }
    if (item.value === null || typeof item.value !== 'object') continue
    const entries = Array.isArray(item.value) ? item.value : Object.values(item.value)
    if (Array.isArray(item.value)) {
      arrayItems += entries.length
      if (entries.length > sdkResponseLimits.arrayLength || arrayItems > sdkResponseLimits.arrayItems) throw new SdkResponseLimitError()
    } else if (entries.length > sdkResponseLimits.objectKeys) throw new SdkResponseLimitError()
    for (const value of entries) pending.push({ value, depth: item.depth + 1 })
    if (pending.length + nodes > sdkResponseLimits.nodes) throw new SdkResponseLimitError()
  }
}

export async function boundedSdkResponse(response: Response, signal: AbortSignal) {
  if (!response.body) return response
  const reader = response.body.getReader()
  const cancel = () => { void reader.cancel().catch(() => {}) }
  signal.addEventListener('abort', cancel, { once: true })
  const buffer = new Uint8Array(sdkResponseLimits.bytes)
  let size = 0
  try {
    const declared = response.headers.get('content-length')
    if (declared && Number(declared) > sdkResponseLimits.bytes) throw new SdkResponseLimitError()
    while (true) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      signal.throwIfAborted()
      if (done) break
      if (size + value.byteLength > sdkResponseLimits.bytes) throw new SdkResponseLimitError()
      buffer.set(value, size)
      size += value.byteLength
    }
  } catch (error) {
    await reader.cancel().catch(() => {})
    throw error
  } finally {
    signal.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
  const bytes = buffer.subarray(0, size)
  const text = new TextDecoder().decode(bytes).trimStart()
  // Inspect JSON containers even if the server lies about Content-Type.
  if (text.startsWith('{') || text.startsWith('[')) {
    let json: unknown
    try { json = JSON.parse(text) } catch { throw new Error('SDK response contained invalid JSON') }
    checkJsonBudget(json)
  } else checkJsonBudget(text)
  const headers = new Headers(response.headers)
  // Bytes from native fetch have already been decompressed. Keep all auth/DPoP
  // and media-type headers, but do not describe the buffered bytes as compressed.
  headers.delete('content-encoding')
  headers.delete('content-length')
  const buffered = new Response(bytes, { status: response.status, statusText: response.statusText, headers })
  Object.defineProperties(buffered, {
    url: { value: response.url },
    redirected: { value: response.redirected },
    type: { value: response.type }
  })
  return buffered
}

export function createSdkFetch(transport: typeof globalThis.fetch = globalThis.fetch) {
  // The official guard retains per-hop HTTPS/DNS/unicast checks. Forward its
  // Undici dispatcher unchanged to native fetch; do not install another one.
  const safeFetch = createSafeFetch({
    fetch: transport,
    responseMaxSize: sdkResponseLimits.bytes,
    timeout: sdkResponseLimits.timeoutMs,
    allowImplicitRedirect: true
  })
  const boundedFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const originalSignal = init?.signal ?? (input instanceof Request ? input.signal : undefined)
    const timeout = AbortSignal.timeout(sdkResponseLimits.timeoutMs)
    const signal = originalSignal ? AbortSignal.any([originalSignal, timeout]) : timeout
    const response = await safeFetch(input, { ...init, signal })
    return boundedSdkResponse(response, signal)
  }
  // Bun's ambient fetch type includes preconnect. Never preconnect outside the
  // guarded dispatcher; Node's SDKs use only the fetch function itself.
  return Object.assign(boundedFetch, { preconnect: () => {} })
}
