// SPDX-FileCopyrightText: 2026 Workshop Europa and contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Agent } from '@atproto/api'
import { createClient, login, resolveAccount } from './client.ts'

async function main() {
  const [handle, option, text] = process.argv.slice(2)
  if (!handle || handle.startsWith('@') || (option && (option !== '--post' || !text))) {
    throw new Error('Usage: bun run example <handle> [--post "explicitly public test post"]')
  }
  const client = createClient()
  const account = await resolveAccount(client, handle)
  console.log(JSON.stringify(account, null, 2))
  const appview = new Agent('https://public.api.bsky.app')
  const profile = await appview.getProfile({ actor: account.did })
  console.log('Public profile:', JSON.stringify(profile.data, null, 2))
  const authorFeed = await appview.getAuthorFeed({ actor: account.did, limit: 5 })
  console.log('Public author feed:', JSON.stringify(authorFeed.data.feed.map(item => ({ uri: item.post.uri, record: item.post.record })), null, 2))

  if (option !== '--post') return
  // Publishing requires the explicit --post flag and browser consent at the real PDS.
  const agent = await login(client, handle, account.did)
  const post = await agent.com.atproto.repo.createRecord({
    repo: account.did,
    collection: 'app.bsky.feed.post',
    record: { $type: 'app.bsky.feed.post', text, createdAt: new Date().toISOString() }
  })
  console.log('Published public record:', post.data.uri)
  // Indexing is asynchronous. Bounded polling verifies the exact URI and CID.
  for (const attempt of Array(12).keys()) {
    await new Promise(resolve => setTimeout(resolve, 5_000))
    const result = await appview.getPosts({ uris: [post.data.uri] })
    if (result.data.posts.some(item => item.uri === post.data.uri && item.cid === post.data.cid)) {
      console.log('The public AppView indexed the published URI and CID')
      const feed = await appview.getAuthorFeed({ actor: account.did, limit: 20 })
      if (!feed.data.feed.some(item => item.post.uri === post.data.uri)) throw new Error('Post is indexed but not yet present in the author feed')
      console.log('The post is also visible in the public author feed')
      return
    }
  }
  throw new Error('Post was created, but external AppView indexing was not verified within 60 seconds. Do not retry publication automatically.')
}

main().catch(() => {
  // SDK errors can contain requests and credentials. Do not dump them.
  console.error('Example did not complete. Check handle resolution, OAuth permissions and AppView indexing. No credentials were logged.')
  process.exitCode = 1
})
