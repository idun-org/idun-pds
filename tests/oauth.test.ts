// SPDX-FileCopyrightText: 2026 Workshop Europa and contributors
// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createClient, scope } from '../examples/client.ts'

test('official Node OAuth SDK initializes with protected HTTP and limited post scope', () => {
  const client = createClient()
  assert.equal(client.clientMetadata.scope, scope)
  assert.equal(scope, 'atproto repo:app.bsky.feed.post?action=create')
  assert.deepEqual(client.clientMetadata.redirect_uris, ['http://127.0.0.1:19876/callback'])
})
