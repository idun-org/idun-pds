// SPDX-FileCopyrightText: 2026 Workshop Europa and contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { spawn, type ChildProcess } from 'node:child_process'
import { createReadStream, createWriteStream } from 'node:fs'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { copyFile, lstat, mkdir, mkdtemp, open, readdir, readFile, rename, rm, statfs, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { createGunzip } from 'node:zlib'
import { compose, config, containerId, image, privateDirectory, root, run, secrets, sha256 } from './lib.ts'

export type Manifest = { version: 1, image: string, createdAt: string, files: Record<string, string> }

export type RestoreLimits = {
  maxCiphertextBytes: number
  maxExpandedBytes: number
  maxFileBytes: number
  maxEntries: number
  maxPathBytes: number
  maxMetadataBytes: number
  maxManifestBytes: number
  maxDurationMs: number
  minFreeBytes: number
  minFreeInodes: number
}

const restoreLimitDefaults: RestoreLimits = {
  maxCiphertextBytes: 8 * 1024 ** 3,
  maxExpandedBytes: 64 * 1024 ** 3,
  maxFileBytes: 32 * 1024 ** 3,
  maxEntries: 100_000,
  maxPathBytes: 4096,
  maxMetadataBytes: 16 * 1024 ** 2,
  maxManifestBytes: 16 * 1024 ** 2,
  maxDurationMs: 60 * 60 * 1000,
  minFreeBytes: 1024 ** 3,
  minFreeInodes: 1024,
}

const restoreLimitNames: Record<keyof RestoreLimits, string> = {
  maxCiphertextBytes: 'PDS_RESTORE_MAX_CIPHERTEXT_BYTES',
  maxExpandedBytes: 'PDS_RESTORE_MAX_EXPANDED_BYTES',
  maxFileBytes: 'PDS_RESTORE_MAX_FILE_BYTES',
  maxEntries: 'PDS_RESTORE_MAX_ENTRIES',
  maxPathBytes: 'PDS_RESTORE_MAX_PATH_BYTES',
  maxMetadataBytes: 'PDS_RESTORE_MAX_METADATA_BYTES',
  maxManifestBytes: 'PDS_RESTORE_MAX_MANIFEST_BYTES',
  maxDurationMs: 'PDS_RESTORE_TIMEOUT_MS',
  minFreeBytes: 'PDS_RESTORE_MIN_FREE_BYTES',
  minFreeInodes: 'PDS_RESTORE_MIN_FREE_INODES',
}

export function restoreLimits(environment: Record<string, string | undefined> = process.env): RestoreLimits {
  const limits = Object.fromEntries(Object.entries(restoreLimitDefaults).map(([key, fallback]) => {
    const name = restoreLimitNames[key as keyof RestoreLimits]
    const text = environment[name]
    const value = text === undefined ? fallback : Number(text)
    if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`${name} must be a positive safe integer`)
    return [key, value]
  })) as RestoreLimits
  if (limits.maxFileBytes > limits.maxExpandedBytes) throw new Error('PDS_RESTORE_MAX_FILE_BYTES cannot exceed PDS_RESTORE_MAX_EXPANDED_BYTES')
  if (limits.maxManifestBytes > limits.maxFileBytes) throw new Error('PDS_RESTORE_MAX_MANIFEST_BYTES cannot exceed PDS_RESTORE_MAX_FILE_BYTES')
  if (limits.maxPathBytes > limits.maxMetadataBytes) throw new Error('PDS_RESTORE_MAX_PATH_BYTES cannot exceed PDS_RESTORE_MAX_METADATA_BYTES')
  if (limits.maxEntries > 1_000_000_000) throw new Error('PDS_RESTORE_MAX_ENTRIES cannot exceed 1000000000')
  if (limits.maxDurationMs > 2_147_483_647) throw new Error('PDS_RESTORE_TIMEOUT_MS cannot exceed 2147483647')
  return limits
}

type FileHashOptions = { limits?: RestoreLimits, signal?: AbortSignal }

async function hashTree(directory: string, prefix = '', options: FileHashOptions = {}) {
  const files: Record<string, string> = {}
  const directories = [prefix]
  let entries = 0
  let totalBytes = 0
  let metadataBytes = 0
  while (directories.length) {
    const current = directories.pop()!
    for (const entry of await readdir(join(directory, current), { withFileTypes: true })) {
      if (options.signal?.aborted) throw new Error('Recovery exceeded the operation time limit')
      const name = join(current, entry.name)
      const path = join(directory, name)
      const info = await lstat(path)
      entries++
      metadataBytes += Buffer.byteLength(name) + 128
      if (options.limits && (entries > options.limits.maxEntries || Buffer.byteLength(name) > options.limits.maxPathBytes || metadataBytes > options.limits.maxMetadataBytes)) {
        throw new Error('Extracted archive metadata exceeds the configured recovery limits')
      }
      if (info.isDirectory()) directories.push(name)
      else if (info.isFile()) {
        totalBytes += info.size
        if (options.limits && (info.size > options.limits.maxFileBytes || totalBytes > options.limits.maxExpandedBytes)) {
          throw new Error('Extracted archive content exceeds the configured recovery limits')
        }
        files[name] = await sha256(path, options.signal)
      } else throw new Error('Backup state must contain only regular files and directories')
    }
  }
  return { files, entries, totalBytes }
}

export async function fileHashes(directory: string, prefix = '', options: FileHashOptions = {}): Promise<Record<string, string>> {
  return (await hashTree(directory, prefix, options)).files
}

function canonicalArchivePath(name: string, maxPathBytes: number) {
  if (Buffer.byteLength(name) > maxPathBytes) throw new Error('Archive path exceeds the configured recovery limit')
  name = name.replace(/^\.\//, '').replace(/\/$/, '')
  if (!name || name === '.') return undefined
  const segments = name.split('/')
  if (isAbsolute(name) || name.includes('\\') || name.includes('\0') || segments.some(segment => !segment || segment === '.' || segment === '..') || !/^(data(?:\/|$)|config(?:\/|$)|manifest\.json$)/.test(name)) {
    throw new Error('Unsafe or unexpected archive path')
  }
  return name
}

export function validateArchivePaths(names: string[], maxPathBytes = restoreLimitDefaults.maxPathBytes) {
  for (const name of names) canonicalArchivePath(name, maxPathBytes)
}

type ArchiveSummary = { entries: number, files: number, expandedBytes: number, allocationBytes: bigint }
type PaxAttributes = Map<string, string>

const textDecoder = new TextDecoder('utf-8', { fatal: true })

function tarString(field: Buffer) {
  const end = field.indexOf(0)
  const value = end === -1 ? field : field.subarray(0, end)
  if (end !== -1 && field.subarray(end).some(byte => byte !== 0)) throw new Error('Malformed tar string field')
  try { return textDecoder.decode(value) } catch { throw new Error('Archive names must be valid UTF-8') }
}

function tarNumber(field: Buffer) {
  if (field[0] & 0x80) {
    if (field[0] & 0x40) throw new Error('Negative tar numbers are not allowed')
    let value = BigInt(field[0] & 0x3f)
    for (const byte of field.subarray(1)) value = (value << 8n) | BigInt(byte)
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Tar number exceeds the supported range')
    return Number(value)
  }
  let start = 0
  let end = field.length
  while (start < end && field[start] === 32) start++
  while (end > start && (field[end - 1] === 0 || field[end - 1] === 32)) end--
  if (field.subarray(start, end).some(byte => byte < 48 || byte > 55) || field.subarray(end).some(byte => byte !== 0 && byte !== 32)) throw new Error('Malformed tar number')
  const text = field.subarray(start, end).toString('ascii')
  const value = text ? Number.parseInt(text, 8) : 0
  if (!Number.isSafeInteger(value)) throw new Error('Tar number exceeds the supported range')
  return value
}

function validateTarChecksum(header: Buffer) {
  const expected = tarNumber(header.subarray(148, 156))
  let actual = 0
  for (let index = 0; index < header.length; index++) actual += index >= 148 && index < 156 ? 32 : header[index]
  if (actual !== expected) throw new Error('Invalid tar header checksum')
}

function tarHeaderName(header: Buffer) {
  const name = tarString(header.subarray(0, 100))
  const magic = header.subarray(257, 265)
  if (magic.subarray(0, 6).equals(Buffer.from('ustar\0', 'latin1'))) {
    if (!magic.subarray(6, 8).equals(Buffer.from('00', 'latin1'))) throw new Error('Unsupported tar header version')
    const prefix = tarString(header.subarray(345, 500))
    return prefix ? `${prefix}/${name}` : name
  }
  if (magic.equals(Buffer.from('ustar  \0', 'latin1')) || magic.every(byte => byte === 0)) return name
  throw new Error('Unsupported tar header format')
}

function parsePax(payload: Buffer) {
  const attributes: PaxAttributes = new Map()
  let offset = 0
  while (offset < payload.length) {
    const space = payload.indexOf(32, offset)
    if (space === -1) throw new Error('Malformed PAX record')
    const lengthBytes = payload.subarray(offset, space)
    if (!lengthBytes.length || lengthBytes[0] < 49 || lengthBytes[0] > 57 || lengthBytes.subarray(1).some(byte => byte < 48 || byte > 57)) throw new Error('Malformed PAX record length')
    const lengthText = lengthBytes.toString('ascii')
    const length = Number(lengthText)
    const end = offset + length
    if (!Number.isSafeInteger(length) || end > payload.length || payload[end - 1] !== 10) throw new Error('Malformed PAX record length')
    const equals = payload.indexOf(61, space + 1)
    if (equals === -1 || equals >= end - 1) throw new Error('Malformed PAX attribute')
    const keyBytes = payload.subarray(space + 1, equals)
    if (!keyBytes.length || keyBytes.some(byte => byte < 0x21 || byte > 0x7e || byte === 0x3d)) throw new Error('Malformed PAX attribute name')
    const key = keyBytes.toString('ascii')
    let value: string
    try { value = textDecoder.decode(payload.subarray(equals + 1, end - 1)) } catch { throw new Error('PAX values must be valid UTF-8') }
    attributes.set(key, value)
    offset = end
  }
  return attributes
}

function validatePaxAttributes(attributes: PaxAttributes, global: boolean) {
  const allowed = new Set(['atime', 'charset', 'comment', 'ctime', 'gid', 'gname', 'hdrcharset', 'mtime', 'path', 'size', 'uid', 'uname'])
  for (const [key, value] of attributes) {
    const lower = key.toLowerCase()
    if (lower === 'linkpath' || !allowed.has(key)) throw new Error('Unsupported PAX filesystem metadata')
    if (global && (lower === 'path' || lower === 'size')) throw new Error('Global PAX path and size overrides are not allowed')
    if (lower === 'hdrcharset' && value !== 'UTF-8') throw new Error('Binary PAX paths are not allowed')
  }
}

async function * tarBlocks(path: string, limits: RestoreLimits, signal: AbortSignal) {
  const source = createReadStream(path, { signal })
  const gunzip = createGunzip()
  const stream = source.pipe(gunzip)
  const abort = () => gunzip.destroy(new Error('Archive inspection exceeded the operation time limit'))
  if (signal.aborted) abort()
  else signal.addEventListener('abort', abort, { once: true })
  const maxTarBytes = BigInt(limits.maxExpandedBytes) + BigInt(limits.maxEntries) * (BigInt(limits.maxPathBytes) + 1536n) + 10n * 1024n * 1024n
  let total = 0n
  let buffered = Buffer.alloc(0)
  try {
    for await (const value of stream) {
      const chunk = Buffer.from(value)
      total += BigInt(chunk.length)
      if (total > maxTarBytes) throw new Error('Expanded tar stream exceeds the configured recovery limits')
      buffered = Buffer.concat([buffered, chunk])
      while (buffered.length >= 512) {
        yield Buffer.from(buffered.subarray(0, 512))
        buffered = buffered.subarray(512)
      }
    }
    if (buffered.length) throw new Error('Truncated tar block')
  } finally {
    signal.removeEventListener('abort', abort)
    source.destroy()
    gunzip.destroy()
  }
}

export async function inspectArchive(path: string, limits: RestoreLimits, signal: AbortSignal, blockSize = 4096n): Promise<ArchiveSummary> {
  const names = new Set<string>()
  let entries = 0
  let files = 0
  let expandedBytes = 0
  let allocationBytes = 0n
  let metadataBytes = 0
  let headerCount = 0
  let zeroBlocks = 0
  let ended = false
  let remainingBlocks = 0
  let extension: { type: 'L' | 'x' | 'g', size: number, chunks: Buffer[] } | undefined
  let longName: string | undefined
  let pax: PaxAttributes | undefined

  const finishExtension = () => {
    const payload = Buffer.concat(extension!.chunks).subarray(0, extension!.size)
    if (extension!.type === 'L') {
      const nul = payload.indexOf(0)
      const nameBytes = nul === -1 ? payload : payload.subarray(0, nul)
      if (nul !== -1 && payload.subarray(nul).some(byte => byte !== 0)) throw new Error('Malformed GNU long name')
      try { longName = textDecoder.decode(nameBytes) } catch { throw new Error('Archive names must be valid UTF-8') }
      if (Buffer.byteLength(longName) > limits.maxPathBytes) throw new Error('Archive path exceeds the configured recovery limit')
    } else {
      const attributes = parsePax(payload)
      validatePaxAttributes(attributes, extension!.type === 'g')
      if (extension!.type === 'x') pax = attributes
    }
    extension = undefined
  }

  for await (const block of tarBlocks(path, limits, signal)) {
    if (remainingBlocks) {
      if (extension) extension.chunks.push(block)
      remainingBlocks--
      if (!remainingBlocks && extension) finishExtension()
      continue
    }
    if (block.every(byte => byte === 0)) {
      zeroBlocks++
      if (zeroBlocks >= 2) ended = true
      continue
    }
    if (ended) throw new Error('Nonzero data follows the tar end marker')
    zeroBlocks = 0
    validateTarChecksum(block)
    headerCount++
    if (headerCount > limits.maxEntries * 2 + 16) throw new Error('Archive header count exceeds the configured recovery limit')
    const headerName = tarHeaderName(block)
    const rawSize = tarNumber(block.subarray(124, 136))
    const typeByte = block[156]
    const type = typeByte === 0 ? '0' : String.fromCharCode(typeByte)
    if (type === 'L' || type === 'x' || type === 'g') {
      if (extension || longName !== undefined || pax !== undefined) throw new Error('Conflicting tar metadata extensions')
      if (rawSize > limits.maxMetadataBytes) throw new Error('Tar metadata exceeds the configured recovery limit')
      extension = { type, size: rawSize, chunks: [] }
      remainingBlocks = Math.ceil(rawSize / 512)
      if (!remainingBlocks) finishExtension()
      continue
    }
    if (type !== '0' && type !== '5') throw new Error('Archive links, sparse files and special files are not allowed')
    if (longName && pax?.has('path')) throw new Error('Conflicting archive path extensions')
    const name = longName ?? pax?.get('path') ?? headerName
    const sizeText = pax?.get('size')
    const size = sizeText === undefined ? rawSize : /^[0-9]+$/.test(sizeText) ? Number(sizeText) : Number.NaN
    longName = undefined
    pax = undefined
    if (!Number.isSafeInteger(size) || size < 0) throw new Error('Invalid PAX file size')
    if (name.endsWith('/') && type !== '5') throw new Error('Archive entry type does not match its path')
    const canonical = canonicalArchivePath(name, limits.maxPathBytes)
    if (canonical) {
      if (names.has(canonical)) throw new Error('Duplicate archive path')
      names.add(canonical)
      entries++
      metadataBytes += Buffer.byteLength(canonical) + 128
      if (entries > limits.maxEntries || metadataBytes > limits.maxMetadataBytes) throw new Error('Archive metadata exceeds the configured recovery limits')
      if (type === '5') {
        if (size !== 0) throw new Error('Archive directories must not contain data')
        allocationBytes += blockSize
      } else {
        files++
        if (size > limits.maxFileBytes) throw new Error('Archive file exceeds the configured recovery limit')
        if (canonical === 'manifest.json' && size > limits.maxManifestBytes) throw new Error('Archive manifest exceeds the configured recovery limit')
        expandedBytes += size
        if (!Number.isSafeInteger(expandedBytes) || expandedBytes > limits.maxExpandedBytes) throw new Error('Archive content exceeds the configured recovery limit')
        const bytes = BigInt(size)
        allocationBytes += (bytes + blockSize - 1n) / blockSize * blockSize + blockSize
      }
    } else if (type !== '5' || size !== 0) throw new Error('The archive root must be a directory')
    remainingBlocks = Math.ceil(size / 512)
  }
  if (remainingBlocks || extension || longName || pax) throw new Error('Truncated archive entry')
  if (zeroBlocks < 2) throw new Error('Tar end marker is missing')
  if (!names.has('manifest.json')) throw new Error('Backup manifest is missing')
  return { entries, files, expandedBytes, allocationBytes }
}

function completed(child: ChildProcess, label = 'Backup command', signal?: AbortSignal) {
  child.stderr?.resume()
  return new Promise<void>((resolvePromise, reject) => {
    let settled = false
    const finish = (error?: Error) => {
      if (settled) return
      settled = true
      signal?.removeEventListener('abort', abort)
      if (error) reject(error)
      else resolvePromise()
    }
    const abort = () => {
      child.kill('SIGKILL')
      finish(new Error(`${label} exceeded the operation time limit`))
    }
    child.once('error', () => finish(new Error(`${label} could not start`)))
    child.once('close', code => code === 0 ? finish() : finish(new Error(`${label} failed`)))
    if (signal?.aborted) abort()
    else signal?.addEventListener('abort', abort, { once: true })
  })
}

async function capacity(path: string) {
  const info = await statfs(path)
  return {
    blockSize: BigInt(info.bsize),
    freeBytes: BigInt(info.bsize) * BigInt(info.bavail),
    freeInodes: BigInt(info.ffree),
  }
}

async function requireCapacity(path: string, bytes: bigint, inodes: bigint, limits: RestoreLimits) {
  const available = await capacity(path)
  if (available.freeBytes < bytes + BigInt(limits.minFreeBytes)) throw new Error('Restore staging filesystem does not have enough free space for the configured reserve')
  if (available.freeInodes < inodes + BigInt(limits.minFreeInodes)) throw new Error('Restore staging filesystem does not have enough free inodes for the configured reserve')
  return available.blockSize
}

async function decryptArchive(archive: string, identity: string, output: string, stage: string, limits: RestoreLimits, signal: AbortSignal) {
  const input = await open(resolve(archive), 'r')
  try {
    const info = await input.stat()
    if (!info.isFile() || info.size <= 0) throw new Error('Backup ciphertext must be a nonempty regular file')
    if (info.size > limits.maxCiphertextBytes) throw new Error('Backup ciphertext exceeds the configured recovery limit')
    await requireCapacity(stage, BigInt(info.size), 1n, limits)
    const age = spawn('age', ['-d', '-i', resolve(identity)], { stdio: ['pipe', 'pipe', 'pipe'] })
    let outputBytes = 0
    const boundedOutput = new Transform({
      transform(chunk, _encoding, callback) {
        outputBytes += chunk.length
        callback(outputBytes > info.size ? new Error('Decrypted archive exceeds its bounded ciphertext input') : undefined, chunk)
      },
    })
    const source = input.createReadStream({ autoClose: false, start: 0, end: info.size - 1, signal })
    const destination = createWriteStream(output, { flags: 'wx', mode: 0o600 })
    try {
      await Promise.all([
        completed(age, 'Archive decryption', signal),
        pipeline(source, age.stdin!),
        pipeline(age.stdout!, boundedOutput, destination),
      ])
    } catch (error) {
      age.kill('SIGKILL')
      throw error
    }
    return outputBytes
  } finally {
    await input.close()
  }
}

async function extractArchive(archive: string, destination: string, signal: AbortSignal) {
  const tar = spawn('tar', ['--extract', '--file', '-', '--directory', destination, '--no-same-owner', '--no-same-permissions'], { stdio: ['pipe', 'ignore', 'pipe'] })
  const source = createReadStream(archive, { signal })
  const gunzip = createGunzip()
  try {
    await Promise.all([
      completed(tar, 'Archive extraction', signal),
      pipeline(source, gunzip, tar.stdin!),
    ])
  } catch (error) {
    tar.kill('SIGKILL')
    throw error
  }
}

async function encryptArchive(directory: string, recipient: string, output: string) {
  const tar = spawn('tar', ['-czf', '-', '-C', directory, '.'], { stdio: ['ignore', 'pipe', 'pipe'] })
  const age = spawn('age', ['-r', recipient, '-o', output], { stdio: ['pipe', 'ignore', 'pipe'] })
  try {
    await Promise.all([completed(tar), completed(age), pipeline(tar.stdout!, age.stdin!)])
  } catch (error) {
    tar.kill()
    age.kill()
    throw error
  }
}

async function withLock<T>(work: () => Promise<T>) {
  const lock = join(root, '.maintenance.lock')
  try { await mkdir(lock, { mode: 0o700 }) } catch { throw new Error('Maintenance lock exists. Check for an active backup/restore before removing it.') }
  try { return await work() } finally { await rm(lock, { recursive: true, force: true }) }
}

export async function backup() {
  return withLock(async () => {
    const cfg = await config()
    await secrets()
    const recipient = cfg.BACKUP_RECIPIENT
    if (!/^age1[a-z0-9]+$/.test(recipient || '')) throw new Error('Configure an age BACKUP_RECIPIENT before backup')
    await run('age', ['--version'])
    const destination = resolve(root, cfg.BACKUP_DIRECTORY || './backups')
    await mkdir(destination, { recursive: true, mode: 0o700 })
    await privateDirectory(destination)
    const id = await containerId()
    const inspection = JSON.parse(await run('docker', ['inspect', id]))[0]
    if (inspection.Config.Image !== image) throw new Error('Container image differs from the pinned recovery image')
    const running = Boolean(inspection.State.Running)
    const stage = await mkdtemp(join(tmpdir(), 'idun-pds-backup-'))
    await privateDirectory(stage)
    const output = join(destination, `pds-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}.tar.gz.age`)
    try {
      if (running) await compose(['stop', '-t', '60', 'pds'])
      const state = JSON.parse(await run('docker', ['inspect', id]))[0].State
      if (state.Running || state.ExitCode !== 0) throw new Error('PDS did not stop cleanly; refusing an inconsistent backup')
      await mkdir(join(stage, 'data'), { mode: 0o700 })
      await mkdir(join(stage, 'config'), { mode: 0o700 })
      await run('docker', ['cp', `${id}:/pds/.`, join(stage, 'data')])
      for (const name of ['.env', '.env.secrets', 'compose.yaml', 'compose.risved.yaml', 'compose.local.yaml']) {
        await copyFile(join(root, name), join(stage, 'config', name))
      }
      const manifest: Manifest = { version: 1, image, createdAt: new Date().toISOString(), files: await fileHashes(stage) }
      await writeFile(join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2), { mode: 0o600 })
      await encryptArchive(stage, recipient, `${output}.partial`)
      await rename(`${output}.partial`, output)
      console.log(`Encrypted backup: ${output}`)
      return output
    } finally {
      await rm(`${output}.partial`, { force: true })
      try { await rm(stage, { recursive: true, force: true }) } finally {
        if (running) await compose(['start', 'pds'])
      }
    }
  })
}

async function readManifestFile(payload: string, limits: RestoreLimits): Promise<Manifest> {
  const path = join(payload, 'manifest.json')
  const info = await lstat(path)
  if (!info.isFile() || info.size > limits.maxManifestBytes) throw new Error('Invalid or oversized backup manifest')
  const manifest: unknown = JSON.parse(await readFile(path, 'utf8'))
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('Invalid backup manifest')
  const value = manifest as Partial<Manifest>
  if (value.version !== 1 || value.image !== image || typeof value.createdAt !== 'string' || !value.files || typeof value.files !== 'object' || Array.isArray(value.files)) {
    throw new Error('Unsupported backup version or image; use the matching repository revision')
  }
  const entries = Object.entries(value.files)
  if (entries.length > limits.maxEntries) throw new Error('Backup manifest exceeds the configured entry limit')
  for (const [name, hash] of entries) {
    if (canonicalArchivePath(name, limits.maxPathBytes) !== name || typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) throw new Error('Invalid backup manifest entry')
  }
  return value as Manifest
}

export async function restore(archive: string, identity: string, volume: string, recoveryDirectory: string) {
  if (!archive || !identity || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]+$/.test(volume || '') || !recoveryDirectory) {
    throw new Error('Usage: restore.sh <backup.tar.gz.age> <age-identity-file> <new-empty-volume> <new-recovery-directory>')
  }
  const limits = restoreLimits()
  const signal = AbortSignal.timeout(limits.maxDurationMs)
  return withLock(async () => {
    const stage = await mkdtemp(join(tmpdir(), 'idun-pds-restore-'))
    await privateDirectory(stage)
    let helper: string | undefined
    try {
      const compressed = join(stage, 'backup.tar.gz')
      await decryptArchive(archive, identity, compressed, stage, limits, signal)
      const staging = await capacity(stage)
      const summary = await inspectArchive(compressed, limits, signal, staging.blockSize)
      await requireCapacity(stage, summary.allocationBytes * 2n, BigInt(summary.entries * 2), limits)
      const payload = join(stage, 'payload')
      await mkdir(payload, { mode: 0o700 })
      await extractArchive(compressed, payload, signal)
      const manifest = await readManifestFile(payload, limits)
      const extracted = await hashTree(payload, '', { limits, signal })
      const actual = extracted.files
      if (Object.keys(actual).length !== summary.files || extracted.entries !== summary.entries || extracted.totalBytes !== summary.expandedBytes) {
        throw new Error('Extracted archive does not match its validated headers')
      }
      delete actual['manifest.json']
      if (Object.keys(actual).length !== Object.keys(manifest.files).length || Object.entries(actual).some(([name, hash]) => !Object.hasOwn(manifest.files, name) || manifest.files[name] !== hash)) {
        throw new Error('Backup checksum verification failed')
      }
      for (const required of ['config/.env', 'config/.env.secrets', 'data/account.sqlite']) {
        if (!actual[required]) throw new Error('Backup is missing required recovery state')
      }
      if (await run('docker', ['ps', '-q', '--filter', `volume=${volume}`], undefined, { signal })) throw new Error('Target volume is mounted by a running container')
      // Check destination BEFORE modifying a volume. Existing recovery files are never overwritten.
      const recovery = resolve(recoveryDirectory)
      await mkdir(recovery, { mode: 0o700 })
      await run('docker', ['volume', 'create', volume], undefined, { signal })
      await run('docker', ['run', '--rm', '--network', 'none', '-v', `${volume}:/pds`, '--entrypoint', 'sh', image, '-c', 'test -z "$(ls -A /pds)"'], undefined, { signal })
      helper = await run('docker', ['create', '--network', 'none', '-v', `${volume}:/pds`, '--entrypoint', 'sh', image, '-c', 'true'], undefined, { signal })
      await run('docker', ['cp', `${join(payload, 'data')}/.`, `${helper}:/pds`], undefined, { signal })
      // Host staging changes numeric ownership. The pinned image runs as root,
      // with DAC override capabilities dropped; restored files must belong to it.
      await run('docker', ['run', '--rm', '--network', 'none', '-v', `${volume}:/pds`, '--entrypoint', 'sh', image, '-c', 'chown -R 0:0 /pds && chmod 700 /pds'], undefined, { signal })
      await run('docker', ['cp', `${helper}:/pds/.`, join(stage, 'verification')], undefined, { signal })
      const expected = Object.fromEntries(Object.entries(actual).filter(([name]) => name.startsWith('data/')).map(([name, hash]) => [relative('data', name), hash]))
      const copied = await fileHashes(join(stage, 'verification'), '', { limits, signal })
      if (Object.keys(copied).length !== Object.keys(expected).length || Object.entries(expected).some(([name, hash]) => copied[name] !== hash)) throw new Error('Restored volume checksum verification failed')
      for (const name of await readdir(join(payload, 'config'))) {
        const path = join(payload, 'config', name)
        if (!(await lstat(path)).isFile()) throw new Error('Invalid recovery config')
        await copyFile(path, join(recovery, name))
      }
      // Config files carry administrative and signing keys.
      await run('chmod', ['600', join(recovery, '.env'), join(recovery, '.env.secrets')], undefined, { signal })
      console.log(`Restored and verified volume ${volume}. Configuration saved to ${recovery}. No PDS was started.`)
    } finally {
      try { if (helper) await run('docker', ['rm', helper]) } finally { await rm(stage, { recursive: true, force: true }) }
    }
  })
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2)
  const action = command === 'backup' ? backup() : command === 'restore' ? restore(args[0], args[1], args[2], args[3]) : Promise.reject(new Error('Expected backup or restore'))
  action.catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}
