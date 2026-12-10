// SPDX-FileCopyrightText: 2026 Workshop Europa and contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { randomBytes } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { root } from './lib.ts'

// Rejection sample a scalar in [1, n-1], where n is the secp256k1 group order.
// This also works on Bun builds without secp256k1 ECDH support.
const order = BigInt('0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141')
let key: string
do { key = randomBytes(32).toString('hex') } while (BigInt(`0x${key}`) === 0n || BigInt(`0x${key}`) >= order)
const values = {
  PDS_ADMIN_PASSWORD: randomBytes(32).toString('hex'),
  PDS_JWT_SECRET: randomBytes(32).toString('hex'),
  PDS_DPOP_SECRET: randomBytes(32).toString('hex'),
  PDS_PLC_ROTATION_KEY_K256_PRIVATE_KEY_HEX: key
}
try {
  await writeFile(resolve(root, '.env.secrets'), Object.entries(values).map(([k, v]) => `${k}=${v}\n`).join(''), { flag: 'wx', mode: 0o600 })
  console.log('Created .env.secrets (0600). Existing keys are never overwritten.')
} catch {
  console.error('Could not create .env.secrets. It may already exist; do not regenerate keys for an existing PDS.')
  process.exitCode = 1
}
