// SPDX-FileCopyrightText: 2026 Workshop Europa and contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { spawn, type ChildProcess } from 'node:child_process'
import { pipeline } from 'node:stream/promises'
import { copyFile, lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { compose, config, containerId, image, privateDirectory, root, run, secrets, sha256 } from './lib.ts'

export type Manifest = { version: 1, image: string, createdAt: string, files: Record<string, string> }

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
    if (isAbsolute(name) || name.includes('\\') || name.split('/').includes('..') || !/^(data(?:\/|$)|config(?:\/|$)|manifest\.json$)/.test(name)) {
      throw new Error('Unsafe or unexpected archive path')
    }
  }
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

export async function restore(archive: string, identity: string, volume: string, recoveryDirectory: string) {
  if (!archive || !identity || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]+$/.test(volume || '') || !recoveryDirectory) {
    throw new Error('Usage: restore.sh <backup.tar.gz.age> <age-identity-file> <new-empty-volume> <new-recovery-directory>')
  }
  return withLock(async () => {
    const stage = await mkdtemp(join(tmpdir(), 'idun-pds-restore-'))
    await privateDirectory(stage)
    let helper: string | undefined
    try {
      const compressed = join(stage, 'backup.tar.gz')
      await run('age', ['-d', '-i', resolve(identity), '-o', compressed, resolve(archive)])
      const entries = (await run('tar', ['-tzf', compressed])).split('\n')
      validateArchivePaths(entries)
      const listing = await run('tar', ['-tvzf', compressed])
      if (listing.split('\n').some(line => !/^[-d]/.test(line))) throw new Error('Archive links and special files are not allowed')
      const payload = join(stage, 'payload')
      await mkdir(payload, { mode: 0o700 })
      await run('tar', ['-xzf', compressed, '-C', payload])
      const manifest: Manifest = JSON.parse(await readFile(join(payload, 'manifest.json'), 'utf8'))
      if (manifest.version !== 1 || manifest.image !== image) throw new Error('Unsupported backup version or image; use the matching repository revision')
      const actual = await fileHashes(payload)
      delete actual['manifest.json']
      if (Object.keys(actual).length !== Object.keys(manifest.files).length || Object.entries(actual).some(([name, hash]) => manifest.files[name] !== hash)) {
        throw new Error('Backup checksum verification failed')
      }
      for (const required of ['config/.env', 'config/.env.secrets', 'data/account.sqlite']) {
        if (!actual[required]) throw new Error('Backup is missing required recovery state')
      }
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
      for (const name of await readdir(join(payload, 'config'))) {
        const path = join(payload, 'config', name)
        if (!(await lstat(path)).isFile()) throw new Error('Invalid recovery config')
        await copyFile(path, join(recovery, name))
      }
      // Config files carry administrative and signing keys.
      await run('chmod', ['600', join(recovery, '.env'), join(recovery, '.env.secrets')])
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
