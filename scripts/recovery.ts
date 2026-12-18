// SPDX-FileCopyrightText: 2026 Workshop Europa and contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { spawn, type ChildProcess } from 'node:child_process'
import { createPrivateKey, createPublicKey, createSign, createVerify, generateKeyPairSync, randomBytes, randomUUID, type KeyObject } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { copyFile, lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { compose, config, containerId, image, parseEnv, privateDirectory, root, run, secrets, sha256 } from './lib.ts'

export type Manifest = { version: 2, image: string, createdAt: string, backupId: string, sequence: number, files: Record<string, string> }

const backupIdPattern = /^[a-f0-9]{32}$/
const archivedConfig = ['.env', '.env.secrets'] as const
const publicConfigKeys = new Set([
  'PDS_HOSTNAME', 'PDS_SERVICE_NAME', 'PDS_SERVICE_HANDLE_DOMAINS', 'PDS_DID_PLC_URL', 'PDS_BSKY_APP_VIEW_URL',
  'PDS_BSKY_APP_VIEW_DID', 'PDS_REPORT_SERVICE_URL', 'PDS_REPORT_SERVICE_DID', 'PDS_CRAWLERS', 'PDS_BLOB_UPLOAD_LIMIT',
  'PDS_CONTACT_EMAIL_ADDRESS', 'PDS_TRUSTED_PROXIES', 'PDS_VOLUME_NAME', 'PDS_BIND_ADDRESS', 'PDS_HOST_PORT',
  'COMPOSE_PROJECT_NAME', 'BACKUP_RECIPIENT', 'BACKUP_DIRECTORY', 'BACKUP_ID', 'BACKUP_SIGNING_PRIVATE_KEY',
  'DISK_WARN_PERCENT', 'PDS_PROXY_UPSTREAM', 'PDS_PROXY_NETWORK', 'PDS_PROXY_ALIAS'
])
const requiredSecretKeys = ['PDS_ADMIN_PASSWORD', 'PDS_JWT_SECRET', 'PDS_DPOP_SECRET', 'PDS_PLC_ROTATION_KEY_K256_PRIVATE_KEY_HEX'] as const
const optionalSecretKeys = new Set(['PDS_EMAIL_SMTP_URL', 'PDS_EMAIL_FROM_ADDRESS', 'PDS_MODERATION_EMAIL_SMTP_URL', 'PDS_MODERATION_EMAIL_ADDRESS'])
const secp256k1Order = BigInt('0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141')

export async function fileHashes(directory: string, prefix = ''): Promise<Record<string, string>> {
  const files: Record<string, string> = {}
  for (const entry of await readdir(join(directory, prefix), { withFileTypes: true })) {
    const name = join(prefix, entry.name)
    if (entry.isDirectory()) Object.assign(files, await fileHashes(directory, name))
    else if (entry.isFile()) files[name] = await sha256(join(directory, name))
    else throw new Error('Backup state must contain only regular files and directories')
  }
  return files
}

export function validateArchivePaths(names: string[]) {
  for (let name of names) {
    name = name.replace(/^\.\//, '')
    if (!name || name === '.') continue
    const allowed = /^(?:data(?:\/|$)|config\/?$|config\/\.env(?:\.secrets)?|manifest\.json)$/.test(name)
    if (isAbsolute(name) || name.includes('\\') || name.split('/').includes('..') || !allowed) {
      throw new Error('Unsafe or unexpected archive path')
    }
  }
}

function strictEnv(text: string) {
  const values = parseEnv(text)
  const seen = new Set<string>()
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line)
    if (!match || seen.has(match[1]) || match[2].includes('\0')) throw new Error('Invalid or duplicate recovery environment entry')
    seen.add(match[1])
  }
  return values
}

export function validateRecoveryConfig(name: string, text: string) {
  const values = strictEnv(text)
  if (name === '.env') {
    if (Object.keys(values).some(key => !publicConfigKeys.has(key))) throw new Error('Recovery environment contains an unsupported setting')
    return
  }
  if (name !== '.env.secrets') throw new Error('Unexpected recovery config file')
  const allowed = new Set<string>([...requiredSecretKeys, ...optionalSecretKeys])
  if (Object.keys(values).some(key => !allowed.has(key))) throw new Error('Recovery secrets contain an unsupported setting')
  for (const key of requiredSecretKeys) {
    if (!/^[a-f0-9]{64}$/.test(values[key] || '')) throw new Error(`Recovery secret ${key} has an invalid format`)
  }
  const rotationKey = BigInt(`0x${values.PDS_PLC_ROTATION_KEY_K256_PRIVATE_KEY_HEX}`)
  if (rotationKey === 0n || rotationKey >= secp256k1Order) throw new Error('Recovery PLC rotation key is outside the secp256k1 scalar range')
  for (const prefix of ['PDS_EMAIL', 'PDS_MODERATION_EMAIL']) {
    const smtp = values[`${prefix}_SMTP_URL`]
    const address = values[`${prefix === 'PDS_EMAIL' ? 'PDS_EMAIL_FROM' : 'PDS_MODERATION_EMAIL'}_ADDRESS`]
    if (Boolean(smtp) !== Boolean(address)) throw new Error('Recovery email settings must be configured in pairs')
    if (smtp) {
      let url: URL
      try { url = new URL(smtp) } catch { throw new Error('Recovery SMTP URL has an invalid format') }
      if (url.protocol !== 'smtps:' || !url.hostname) throw new Error('Recovery SMTP URL must use smtps')
    }
    if (address && !/^[^\s@]+@[^\s@]+$/.test(address)) throw new Error('Recovery email address has an invalid format')
  }
}

function backupId(value: string | undefined) {
  if (!backupIdPattern.test(value || '')) throw new Error('Configure BACKUP_ID as 32 lowercase hexadecimal characters')
  return value!
}

function backupSequence(value: string | undefined) {
  if (!/^[1-9][0-9]*$/.test(value || '')) throw new Error('Expected backup sequence must be a positive integer')
  const sequence = Number(value)
  if (!Number.isSafeInteger(sequence)) throw new Error('Expected backup sequence is too large')
  return sequence
}

export function validateManifest(value: unknown, expectedBackupId: string, expectedSequence: number): Manifest {
  if (!value || typeof value !== 'object') throw new Error('Invalid backup manifest')
  const manifest = value as Partial<Manifest>
  if (manifest.version !== 2 || manifest.image !== image) throw new Error('Unsupported backup version or image; use the matching repository revision')
  if (manifest.backupId !== expectedBackupId || manifest.sequence !== expectedSequence) {
    throw new Error('Backup does not match the independently recorded identity and sequence')
  }
  if (typeof manifest.createdAt !== 'string' || Number.isNaN(Date.parse(manifest.createdAt)) || new Date(manifest.createdAt).toISOString() !== manifest.createdAt) {
    throw new Error('Invalid backup creation time')
  }
  if (!manifest.files || typeof manifest.files !== 'object' || Array.isArray(manifest.files) || Object.entries(manifest.files).some(([name, hash]) => !name || !/^[a-f0-9]{64}$/.test(hash))) {
    throw new Error('Invalid backup file manifest')
  }
  return manifest as Manifest
}

async function regularFile(path: string, maximumSize?: number) {
  const stat = await lstat(path)
  if (!stat.isFile() || (maximumSize !== undefined && stat.size > maximumSize)) throw new Error('Backup authentication input must be a bounded regular file')
  return stat
}

function requireP256(key: KeyObject) {
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw new Error('Backup signing keys must use ECDSA P-256')
  }
  return key
}

async function privateSigningKey(path: string) {
  const stat = await regularFile(path, 16_384)
  if (stat.mode & 0o077) throw new Error('Backup signing private key must have mode 0600')
  try { return requireP256(createPrivateKey(await readFile(path))) } catch { throw new Error('Backup signing private key is invalid') }
}

async function signArchive(path: string, key: KeyObject) {
  const signer = createSign('SHA256')
  for await (const chunk of createReadStream(path)) signer.update(chunk)
  signer.end()
  return signer.sign(key)
}

async function verifyArchive(path: string, signaturePath: string, publicKeyPath: string) {
  await regularFile(signaturePath, 1_024)
  await regularFile(publicKeyPath, 16_384)
  let key: KeyObject
  try { key = requireP256(createPublicKey(await readFile(publicKeyPath))) } catch { throw new Error('Pinned backup signing public key is invalid') }
  const verifier = createVerify('SHA256')
  for await (const chunk of createReadStream(path)) verifier.update(chunk)
  verifier.end()
  if (!verifier.verify(key, await readFile(signaturePath))) throw new Error('Backup origin signature verification failed')
}

async function nextBackupSequence() {
  const path = join(root, '.backup-sequence')
  let current = 0
  try {
    const stat = await regularFile(path, 64)
    if (stat.mode & 0o077) throw new Error('Backup sequence state must have mode 0600')
    const text = (await readFile(path, 'utf8')).trim()
    if (!/^(?:0|[1-9][0-9]*)$/.test(text)) throw new Error('Backup sequence state is invalid')
    current = Number(text)
    if (!Number.isSafeInteger(current)) throw new Error('Backup sequence state is too large')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const next = current + 1
  if (!Number.isSafeInteger(next)) throw new Error('Backup sequence state is exhausted')
  const partial = `${path}.${randomUUID()}.partial`
  try {
    await writeFile(partial, `${next}\n`, { flag: 'wx', mode: 0o600 })
    await rename(partial, path)
  } finally {
    await rm(partial, { force: true })
  }
  return next
}

function completed(child: ChildProcess) {
  child.stderr?.resume()
  return new Promise<void>((resolvePromise, reject) => {
    child.once('error', () => reject(new Error('Backup command could not start')))
    child.once('close', code => code === 0 ? resolvePromise() : reject(new Error('Backup command failed')))
  })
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
    const recoveryConfig = new Map<string, string>()
    for (const name of archivedConfig) {
      const text = await readFile(join(root, name), 'utf8')
      validateRecoveryConfig(name, text)
      recoveryConfig.set(name, text)
    }
    const recipient = cfg.BACKUP_RECIPIENT
    if (!/^age1[a-z0-9]+$/.test(recipient || '')) throw new Error('Configure an age BACKUP_RECIPIENT before backup')
    const id = backupId(cfg.BACKUP_ID)
    if (!cfg.BACKUP_SIGNING_PRIVATE_KEY) throw new Error('Configure BACKUP_SIGNING_PRIVATE_KEY before backup')
    await run('age', ['--version'])
    const destination = resolve(root, cfg.BACKUP_DIRECTORY || './backups')
    const signingKeyPath = resolve(root, cfg.BACKUP_SIGNING_PRIVATE_KEY)
    const keyLocation = relative(destination, signingKeyPath)
    if (!keyLocation || (!keyLocation.startsWith('..') && !isAbsolute(keyLocation))) throw new Error('Backup signing key must not be stored in the backup directory')
    const signingKey = await privateSigningKey(signingKeyPath)
    const sequence = await nextBackupSequence()
    await mkdir(destination, { recursive: true, mode: 0o700 })
    await privateDirectory(destination)
    const container = await containerId()
    const inspection = JSON.parse(await run('docker', ['inspect', container]))[0]
    if (inspection.Config.Image !== image) throw new Error('Container image differs from the pinned recovery image')
    const running = Boolean(inspection.State.Running)
    const stage = await mkdtemp(join(tmpdir(), 'idun-pds-backup-'))
    await privateDirectory(stage)
    const output = join(destination, `pds-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}.tar.gz.age`)
    const signature = `${output}.sig`
    try {
      if (running) await compose(['stop', '-t', '60', 'pds'])
      const state = JSON.parse(await run('docker', ['inspect', container]))[0].State
      if (state.Running || state.ExitCode !== 0) throw new Error('PDS did not stop cleanly; refusing an inconsistent backup')
      await mkdir(join(stage, 'data'), { mode: 0o700 })
      await mkdir(join(stage, 'config'), { mode: 0o700 })
      await run('docker', ['cp', `${container}:/pds/.`, join(stage, 'data')])
      for (const name of archivedConfig) {
        await writeFile(join(stage, 'config', name), recoveryConfig.get(name)!, { mode: 0o600 })
      }
      const manifest: Manifest = { version: 2, image, createdAt: new Date().toISOString(), backupId: id, sequence, files: await fileHashes(stage) }
      await writeFile(join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2), { mode: 0o600 })
      await encryptArchive(stage, recipient, `${output}.partial`)
      await writeFile(`${signature}.partial`, await signArchive(`${output}.partial`, signingKey), { flag: 'wx', mode: 0o600 })
      await rename(`${output}.partial`, output)
      try { await rename(`${signature}.partial`, signature) } catch (error) {
        await rm(output, { force: true })
        throw error
      }
      console.log(`Encrypted backup: ${output}`)
      console.log(`Detached signature: ${signature}`)
      console.log(`Independent recovery record: BACKUP_ID=${id} BACKUP_SEQUENCE=${sequence}`)
      return output
    } finally {
      await rm(`${output}.partial`, { force: true })
      await rm(`${signature}.partial`, { force: true })
      try { await rm(stage, { recursive: true, force: true }) } finally {
        if (running) await compose(['start', 'pds'])
      }
    }
  })
}

export async function restore(archive: string, identity: string, publicKey: string, expectedId: string, expectedSequenceValue: string, volume: string, recoveryDirectory: string) {
  if (!archive || !identity || !publicKey || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]+$/.test(volume || '') || !recoveryDirectory) {
    throw new Error('Usage: restore.sh <backup.tar.gz.age> <age-identity-file> <signing-public-key> <expected-backup-id> <expected-sequence> <new-empty-volume> <new-recovery-directory>')
  }
  const authenticatedId = backupId(expectedId)
  const authenticatedSequence = backupSequence(expectedSequenceValue)
  return withLock(async () => {
    const stage = await mkdtemp(join(tmpdir(), 'idun-pds-restore-'))
    await privateDirectory(stage)
    let helper: string | undefined
    try {
      const sourceArchive = resolve(archive)
      const sourceSignature = `${sourceArchive}.sig`
      await regularFile(sourceArchive)
      await regularFile(sourceSignature, 1_024)
      const stagedArchive = join(stage, 'backup.tar.gz.age')
      const stagedSignature = join(stage, 'backup.tar.gz.age.sig')
      await copyFile(sourceArchive, stagedArchive)
      await copyFile(sourceSignature, stagedSignature)
      await verifyArchive(stagedArchive, stagedSignature, resolve(publicKey))
      const compressed = join(stage, 'backup.tar.gz')
      await run('age', ['-d', '-i', resolve(identity), '-o', compressed, stagedArchive])
      const entries = (await run('tar', ['-tzf', compressed])).split('\n')
      validateArchivePaths(entries)
      const listing = await run('tar', ['-tvzf', compressed])
      if (listing.split('\n').some(line => !/^[-d]/.test(line))) throw new Error('Archive links and special files are not allowed')
      const payload = join(stage, 'payload')
      await mkdir(payload, { mode: 0o700 })
      await run('tar', ['-xzf', compressed, '-C', payload])
      const manifest = validateManifest(JSON.parse(await readFile(join(payload, 'manifest.json'), 'utf8')), authenticatedId, authenticatedSequence)
      const actual = await fileHashes(payload)
      delete actual['manifest.json']
      if (Object.keys(actual).length !== Object.keys(manifest.files).length || Object.entries(actual).some(([name, hash]) => !Object.hasOwn(manifest.files, name) || manifest.files[name] !== hash)) {
        throw new Error('Backup checksum verification failed')
      }
      for (const required of ['config/.env', 'config/.env.secrets', 'data/account.sqlite']) {
        if (!actual[required]) throw new Error('Backup is missing required recovery state')
      }
      for (const name of archivedConfig) validateRecoveryConfig(name, await readFile(join(payload, 'config', name), 'utf8'))
      if (await run('docker', ['ps', '-q', '--filter', `volume=${volume}`])) throw new Error('Target volume is mounted by a running container')
      // Check destination BEFORE modifying a volume. Existing recovery files are never overwritten.
      const recovery = resolve(recoveryDirectory)
      await mkdir(recovery, { mode: 0o700 })
      await run('docker', ['volume', 'create', volume])
      await run('docker', ['run', '--rm', '--network', 'none', '-v', `${volume}:/pds`, '--entrypoint', 'sh', image, '-c', 'test -z "$(ls -A /pds)"'])
      helper = await run('docker', ['create', '--network', 'none', '-v', `${volume}:/pds`, '--entrypoint', 'sh', image, '-c', 'true'])
      await run('docker', ['cp', `${join(payload, 'data')}/.`, `${helper}:/pds`])
      // Host staging changes numeric ownership. The pinned image runs as root,
      // with DAC override capabilities dropped; restored files must belong to it.
      await run('docker', ['run', '--rm', '--network', 'none', '-v', `${volume}:/pds`, '--entrypoint', 'sh', image, '-c', 'chown -R 0:0 /pds && chmod 700 /pds'])
      await run('docker', ['cp', `${helper}:/pds/.`, join(stage, 'verification')])
      const expected = Object.fromEntries(Object.entries(actual).filter(([name]) => name.startsWith('data/')).map(([name, hash]) => [relative('data', name), hash]))
      const copied = await fileHashes(join(stage, 'verification'))
      if (Object.keys(copied).length !== Object.keys(expected).length || Object.entries(expected).some(([name, hash]) => copied[name] !== hash)) throw new Error('Restored volume checksum verification failed')
      for (const name of archivedConfig) {
        const path = join(payload, 'config', name)
        if (!(await lstat(path)).isFile()) throw new Error('Invalid recovery config')
        await copyFile(path, join(recovery, name))
      }
      // Recovery config carries administrative, JWT and PLC signing secrets.
      await run('chmod', ['600', join(recovery, '.env'), join(recovery, '.env.secrets')])
      console.log(`Restored and verified volume ${volume}. Configuration saved to ${recovery}. No PDS was started.`)
    } finally {
      try { if (helper) await run('docker', ['rm', helper]) } finally { await rm(stage, { recursive: true, force: true }) }
    }
  })
}

export async function generateSigningKey(privatePath: string, publicPath: string) {
  if (!privatePath || !publicPath || resolve(privatePath) === resolve(publicPath)) {
    throw new Error('Usage: recovery.ts generate-signing-key <private-key.pem> <public-key.pem>')
  }
  const pair = generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' }
  })
  const resolvedPrivate = resolve(privatePath)
  let privateCreated = false
  try {
    await writeFile(resolvedPrivate, pair.privateKey, { flag: 'wx', mode: 0o600 })
    privateCreated = true
    await writeFile(resolve(publicPath), pair.publicKey, { flag: 'wx', mode: 0o644 })
  } catch {
    if (privateCreated) await rm(resolvedPrivate, { force: true })
    throw new Error('Signing key files must be new paths in existing protected directories')
  }
  console.log(`BACKUP_ID=${randomBytes(16).toString('hex')}`)
  console.log(`Backup signing public key: ${resolve(publicPath)}`)
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2)
  const action = command === 'backup' ? backup()
    : command === 'restore' ? restore(args[0], args[1], args[2], args[3], args[4], args[5], args[6])
      : command === 'generate-signing-key' ? generateSigningKey(args[0], args[1])
        : Promise.reject(new Error('Expected backup, restore or generate-signing-key'))
  action.catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}
