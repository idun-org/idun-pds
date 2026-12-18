// SPDX-FileCopyrightText: 2026 Workshop Europa and contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { spawn } from 'node:child_process'
import { chmod, lstat, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

export const root = fileURLToPath(new URL('../', import.meta.url))
export const image = 'ghcr.io/bluesky-social/pds:0.4.600@sha256:56a265473c54e76aa69902f73a6ec6eb44d90b49a40526a725bcf69ec3e22f93'
export const reserved = new Set(['www', 'api', 'auth', 'mail', 'pds', 'admin', 'docs', 'verify'])

export function parseEnv(text: string) {
  const result: Record<string, string> = {}
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line)
    if (!match) throw new Error('Invalid env line: use unquoted KEY=value syntax')
    result[match[1]] = match[2]
  }
  return result
}

export async function config() {
  return parseEnv(await readFile(resolve(root, '.env'), 'utf8'))
}

export function serviceUrl(hostname: string) {
  const url = new URL(`https://${hostname}`)
  if (!hostname || url.hostname !== hostname || url.port || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('PDS_HOSTNAME must be a lowercase ASCII hostname without a scheme, port or path')
  }
  return url.origin
}

export async function secrets() {
  const path = resolve(root, '.env.secrets')
  const stat = await lstat(path)
  if (!stat.isFile() || (stat.mode & 0o077)) throw new Error('.env.secrets must be a regular file with mode 0600')
  return parseEnv(await readFile(path, 'utf8'))
}

export function validateHandle(handle: string, domains: string[]) {
  if (handle !== handle.toLowerCase() || handle.length > 253) throw new Error('Handle must be lowercase ASCII')
  const suffix = domains.find(domain => handle.endsWith(domain))
  if (!suffix) throw new Error('Handle is outside the enabled service domains')
  const name = handle.slice(0, -suffix.length)
  if (!/^[a-z0-9](?:[a-z0-9-]{1,16}[a-z0-9])$/.test(name) || reserved.has(name)) {
    throw new Error('Invalid or reserved account name')
  }
  return handle
}

export async function run(command: string, args: string[], input?: string) {
  return await new Promise<string>((resolvePromise, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] })
    let output = ''
    // Command stderr is intentionally suppressed: Docker/HTTP tools may expose secrets.
    child.stdout.on('data', data => { output += data })
    child.stderr.resume()
    child.on('error', () => reject(new Error(`${command} could not start`)))
    child.on('close', code => code === 0 ? resolvePromise(output.trim()) : reject(new Error(`${command} failed (exit ${code})`)))
    child.stdin.on('error', () => {})
    child.stdin.end(input)
  })
}

export function compose(args: string[]) {
  const files = (process.env.PDS_COMPOSE_FILES || 'compose.yaml').split(',')
  return run('docker', ['compose', ...files.flatMap(file => ['-f', file]), ...args])
}

export async function containerId() {
  const id = await compose(['ps', '-aq', 'pds'])
  if (!/^[a-f0-9]{12,64}$/.test(id)) throw new Error('Expected exactly one PDS container')
  return id
}

export async function privateDirectory(path: string) {
  await chmod(path, 0o700)
}

export async function sha256(path: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

export const responseBodyLimits = Object.freeze({
  // A did:plc is tens of bytes; allow whitespace without accepting an open-ended document.
  identity: 1024,
  // Administrative list responses can contain 100 accounts, so retain a larger bounded budget.
  json: 1024 * 1024
})

export class ResponseBodyLimitError extends Error {
  constructor() {
    super('Response body exceeds the permitted size')
    this.name = 'ResponseBodyLimitError'
  }
}

export async function boundedResponseText(response: Response, maxBytes: number) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new TypeError('Response byte limit must be a non-negative safe integer')
  const declared = response.headers.get('content-length')
  if (declared !== null) {
    const declaredBytes = Number(declared)
    if (!/^[0-9]+$/.test(declared) || !Number.isSafeInteger(declaredBytes) || declaredBytes > maxBytes) {
      try { await response.body?.cancel() } catch {}
      throw new ResponseBodyLimitError()
    }
  }
  if (!response.body) return ''

  const reader = response.body.getReader()
  const buffer = new Uint8Array(maxBytes)
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (size + value.byteLength > maxBytes) throw new ResponseBodyLimitError()
      buffer.set(value, size)
      size += value.byteLength
    }
  } catch (error) {
    await reader.cancel().catch(() => {})
    throw error
  } finally {
    reader.releaseLock()
  }
  return new TextDecoder().decode(buffer.subarray(0, size))
}

export async function jsonRequest(url: URL, init: RequestInit = {}) {
  const response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(30_000) })
  if (!response.ok) {
    // Never print server-provided messages or request bodies (may contain credentials).
    let code = 'RequestFailed'
    try {
      const text = await boundedResponseText(response, responseBodyLimits.json)
      code = String(JSON.parse(text).error).replace(/[^a-zA-Z0-9_]/g, '').slice(0, 80)
    } catch {}
    throw new Error(`PDS request failed: HTTP ${response.status} ${code}`)
  }
  const text = await boundedResponseText(response, responseBodyLimits.json)
  return text ? JSON.parse(text) : undefined
}
