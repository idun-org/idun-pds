// SPDX-FileCopyrightText: 2026 Workshop Europa and contributors
// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { randomUUID } from 'node:crypto'
import { image, parseEnv, root } from '../scripts/lib.ts'

const directory = await mkdtemp(join(tmpdir(), 'idun-pds-test-'))
const project = `idun-pds-test-${randomUUID().slice(0, 8)}`
const sourceVolume = `${project}-source`
const restoredVolume = `${project}-restore`
const env = { ...process.env, PDS_COMPOSE_FILES: 'compose.yaml,compose.local.yaml' }
const exec = (command: string, args: string[], allowFailure = false) => new Promise<string>((resolve, reject) => {
  const child = spawn(command, args, { cwd: directory, env, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', data => { output += data })
  child.stderr.resume()
  child.on('error', reject)
  child.on('close', code => code === 0 || allowFailure ? resolve(output.trim()) : reject(new Error(`${command} ${args[0]} failed with exit ${code}`)))
})
const compose = (args: string[]) => exec('docker', ['compose', '-f', 'compose.yaml', '-f', 'compose.local.yaml', ...args])
const script = (name: string, ...args: string[]) => exec('bun', [`scripts/${name}`, ...args])
let port = 0
const socket = createServer()
await new Promise<void>(resolve => socket.listen(0, '127.0.0.1', resolve))
port = (socket.address() as { port: number }).port
await new Promise<void>((resolve, reject) => socket.close(error => error ? reject(error) : resolve()))
const base = `http://127.0.0.1:${port}`
let adminPassword = ''
const request = async (nsid: string, authenticated = false, body?: unknown) => {
  const response = await fetch(`${base}/xrpc/${nsid}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(authenticated ? { authorization: `Basic ${Buffer.from(`admin:${adminPassword}`).toString('base64')}` } : {}), 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000)
  })
  return { status: response.status, data: await response.json() }
}
const waitHealthy = async () => {
  for (const attempt of Array(60).keys()) {
    try { if ((await request('_health')).status === 200) return } catch {}
    await new Promise(resolve => setTimeout(resolve, 1_000))
  }
  const logs = await compose(['logs', '--no-log-prefix', '--no-color', '--tail', '10', 'pds'])
  for (const line of logs.split('\n')) {
    try {
      const log = JSON.parse(line)
      console.error(JSON.stringify({ level: log.level, name: log.name, msg: log.msg, error: log.err?.message }))
    } catch {}
  }
  throw new Error('Disposable PDS did not become healthy')
}
let cfg: Record<string, string>
let passed = false
const saveConfig = () => writeFile(join(directory, '.env'), Object.entries(cfg).map(([k, v]) => `${k}=${v}`).join('\n') + '\n', { mode: 0o600 })

try {
  for (const name of ['compose.yaml', 'compose.local.yaml', 'compose.risved.yaml', 'package.json', 'scripts']) {
    await cp(join(root, name), join(directory, name), { recursive: true })
  }
  await exec('age-keygen', ['-o', join(directory, 'identity.key')])
  const recipient = await exec('age-keygen', ['-y', join(directory, 'identity.key')])
  const signingPrivateKey = join(directory, 'backup-signing-private.pem')
  const signingPublicKey = join(directory, 'backup-signing-public.pem')
  const signingOutput = await script('recovery.ts', 'generate-signing-key', signingPrivateKey, signingPublicKey)
  const backupId = signingOutput.match(/BACKUP_ID=([a-f0-9]{32})/)?.[1]
  assert.ok(backupId)
  cfg = { ...parseEnv(await readFile(join(root, '.env.example'), 'utf8')), PDS_HOSTNAME: 'localhost', PDS_SERVICE_HANDLE_DOMAINS: '.test', PDS_HOST_PORT: String(port), COMPOSE_PROJECT_NAME: project, PDS_VOLUME_NAME: sourceVolume, BACKUP_RECIPIENT: recipient, BACKUP_DIRECTORY: join(directory, 'backups'), BACKUP_ID: backupId, BACKUP_SIGNING_PRIVATE_KEY: signingPrivateKey }
  await saveConfig()
  await script('generate-secrets.ts')
  await assert.rejects(() => script('generate-secrets.ts'))
  adminPassword = parseEnv(await readFile(join(directory, '.env.secrets'), 'utf8')).PDS_ADMIN_PASSWORD
  // Verify the exact production configuration too; do not print resolved secrets.
  await exec('docker', ['compose', '-f', 'compose.yaml', 'config', '-q'])
  await compose(['up', '-d'])
  await waitHealthy()
  await script('health-check.ts', base)
  assert.equal((await request('com.atproto.admin.getInviteCodes')).status, 401)
  const closed = await request('com.atproto.server.createAccount', false, { email: 'test@example.com', handle: 'alfred.test', password: 'not-a-real-user-password' })
  assert.equal(closed.status, 400)
  assert.equal(closed.data.error, 'InvalidInviteCode')
  const invite = JSON.parse(await script('admin.ts', 'create-invite'))
  assert.equal(typeof invite.code, 'string')
  assert.equal(await script('admin.ts', 'list-accounts'), '')
  let container = await compose(['ps', '-q', 'pds'])
  await exec('docker', ['exec', container, 'sh', '-c', 'mkdir -p /pds/blocks && printf persistent-blob-fixture > /pds/blocks/recovery-test'])
  await compose(['restart', 'pds'])
  await waitHealthy()
  assert.equal((await request('com.atproto.admin.getInviteCodes', true)).data.codes[0].code, invite.code)
  console.log('PASS: pinned container, closed registration, admin authentication, invite creation and restart persistence')

  const backupOutput = await script('recovery.ts', 'backup')
  const archive = backupOutput.match(/Encrypted backup: (.+)/)?.[1]
  const recoveryRecord = backupOutput.match(/BACKUP_ID=([a-f0-9]{32}) BACKUP_SEQUENCE=([1-9][0-9]*)/)
  assert.ok(archive)
  assert.equal(recoveryRecord?.[1], backupId)
  assert.equal(recoveryRecord?.[2], '1')
  assert.equal((await readFile(`${archive}.sig`)).length > 0, true)
  await waitHealthy()
  await exec('age-keygen', ['-o', join(directory, 'wrong.key')])
  await assert.rejects(() => script('recovery.ts', 'restore', archive, join(directory, 'wrong.key'), signingPublicKey, backupId, '1', restoredVolume, join(directory, 'wrong-recovery')))
  const unsignedArchive = join(directory, 'unsigned.tar.gz.age')
  await copyFile(archive, unsignedArchive)
  await assert.rejects(() => script('recovery.ts', 'restore', unsignedArchive, join(directory, 'identity.key'), signingPublicKey, backupId, '1', `${project}-unsigned`, join(directory, 'unsigned-recovery')))
  const forgedArchive = join(directory, 'forged.tar.gz.age')
  await copyFile(archive, forgedArchive)
  await copyFile(`${archive}.sig`, `${forgedArchive}.sig`)
  await writeFile(forgedArchive, 'forged', { flag: 'a' })
  await assert.rejects(() => script('recovery.ts', 'restore', forgedArchive, join(directory, 'identity.key'), signingPublicKey, backupId, '1', `${project}-forged`, join(directory, 'forged-recovery')))
  await assert.rejects(() => script('recovery.ts', 'restore', archive, join(directory, 'identity.key'), signingPublicKey, backupId, '2', `${project}-stale`, join(directory, 'stale-recovery')))
  await script('recovery.ts', 'restore', archive, join(directory, 'identity.key'), signingPublicKey, backupId, '1', restoredVolume, join(directory, 'recovery'))
  assert.equal(await readFile(join(directory, 'recovery', '.env'), 'utf8'), await readFile(join(directory, '.env'), 'utf8'))
  assert.equal(await readFile(join(directory, 'recovery', '.env.secrets'), 'utf8'), await readFile(join(directory, '.env.secrets'), 'utf8'))
  assert.deepEqual((await readdir(join(directory, 'recovery'))).sort(), ['.env', '.env.secrets'])
  await assert.rejects(() => script('recovery.ts', 'restore', archive, join(directory, 'identity.key'), signingPublicKey, backupId, '1', restoredVolume, join(directory, 'another-recovery')))

  // Encryption failure must restart the original PDS and leave no partial archive.
  cfg.BACKUP_RECIPIENT = 'age1invalidrecipient'
  await saveConfig()
  await assert.rejects(() => script('recovery.ts', 'backup'))
  await waitHealthy()
  assert.equal((await readdir(join(directory, 'backups'))).some(name => name.endsWith('.partial')), false)
  console.log('PASS: signed cold backup, forgery/replay rejection, checksum restore, nonempty-volume refusal and failure recovery')

  await compose(['down'])
  cfg.PDS_VOLUME_NAME = restoredVolume
  cfg.BACKUP_RECIPIENT = recipient
  await saveConfig()
  await compose(['up', '-d', '--force-recreate'])
  await waitHealthy()
  assert.equal((await request('com.atproto.admin.getInviteCodes', true)).data.codes[0].code, invite.code)
  container = await compose(['ps', '-q', 'pds'])
  assert.equal(await exec('docker', ['exec', container, 'cat', '/pds/blocks/recovery-test']), 'persistent-blob-fixture')
  // A hosted runner may legitimately exceed the operator's disk warning level.
  // Require a parsed measurement; a capacity warning is not a restore failure.
  const disk = await exec('bun', ['scripts/disk-check.ts'], true)
  assert.match(disk, /^Persistent storage filesystem: \d+% used \(threshold 80%\)$/)
  console.log(disk)
  console.log('PASS: restored PDS boots with preserved database, blob fixture and administrative credentials')
  console.log(`Tested image: ${image}`)
  passed = true
} finally {
  if (!passed && process.env.PDS_KEEP_TEST_FAILURE === '1') console.error(`Retained disposable test state: ${directory}`)
  else {
    await compose(['down']).catch(() => {})
    for (const volume of [sourceVolume, restoredVolume]) await exec('docker', ['volume', 'rm', volume], true)
    await rm(directory, { recursive: true, force: true })
  }
}
