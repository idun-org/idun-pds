// SPDX-FileCopyrightText: 2026 Workshop Europa and contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { config, jsonRequest, serviceUrl } from './lib.ts'

try {
  const cfg = await config()
  const base = new URL(process.argv[2] || serviceUrl(cfg.PDS_HOSTNAME))
  if (base.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)) throw new Error('Use HTTPS for remote checks')
  await jsonRequest(new URL('/xrpc/_health', base))
  const description = await jsonRequest(new URL('/xrpc/com.atproto.server.describeServer', base))
  if (description.inviteCodeRequired !== true) throw new Error('Invite-only registration is not enabled')
  for (const domain of cfg.PDS_SERVICE_HANDLE_DOMAINS.split(',')) {
    if (!description.availableUserDomains.includes(domain)) throw new Error(`Missing service handle domain ${domain}`)
  }
  console.log('PDS health, invite-only registration and handle domains verified')
} catch (error) {
  console.error((error as Error).message)
  process.exitCode = 1
}
