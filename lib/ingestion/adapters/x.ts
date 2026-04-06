import type { SourceAdapter, RawItem } from '../types'

/**
 * X.com (Twitter) Adapter — stub for future integration.
 *
 * Possible approaches:
 *   1. X API v2 (requires paid Basic plan $100/mo for search)
 *   2. Nitter instances (third-party, may be unreliable)
 *   3. Browser automation (Playwright)
 *
 * Configure:
 *   X_BEARER_TOKEN  — X API v2 bearer token
 *   X_SEARCH_QUERY  — Search query (default: "Looki L1 OR Looki wearable")
 *   X_MAX_TWEETS    — Max tweets to fetch (default: 200)
 */

function getBearerToken(): string | undefined {
  return process.env.X_BEARER_TOKEN
}

function getSearchQuery(): string {
  return process.env.X_SEARCH_QUERY || 'Looki L1 OR Looki wearable OR Looki AI'
}

function getMaxTweets(): number {
  const env = process.env.X_MAX_TWEETS
  if (env) { const n = parseInt(env, 10); if (!isNaN(n) && n > 0) return n }
  return 200
}

export const xAdapter: SourceAdapter = {
  name: 'x',
  priority: 'B',
  description: 'X.com (Twitter) — requires X_BEARER_TOKEN (API v2 Basic plan)',
  requiresAuth: true,

  isAvailable(): boolean {
    return !!getBearerToken()
  },

  async fetch(keywords: string[]): Promise<RawItem[]> {
    const token = getBearerToken()
    if (!token) return []

    const query = getSearchQuery()
    const maxTweets = getMaxTweets()

    console.log(`[x] Searching: "${query}" (max ${maxTweets})...`)

    const items: RawItem[] = []
    let nextToken: string | undefined

    while (items.length < maxTweets) {
      const params = new URLSearchParams({
        query,
        max_results: String(Math.min(100, maxTweets - items.length)),
        'tweet.fields': 'created_at,author_id,text',
        'user.fields': 'username',
        expansions: 'author_id',
      })
      if (nextToken) params.set('next_token', nextToken)

      try {
        const res = await fetch(`https://api.twitter.com/2/tweets/search/recent?${params}`, {
          headers: { Authorization: `Bearer ${token}` },
        })

        if (!res.ok) {
          console.warn(`[x] API error: ${res.status}`)
          break
        }

        const data = await res.json()
        const tweets = data.data || []
        const users = new Map<string, string>((data.includes?.users || []).map((u: { id: string; username: string }) => [u.id, u.username] as [string, string]))

        for (const tweet of tweets) {
          items.push({
            rawId: tweet.id,
            platform: 'x',
            title: `X · @${users.get(tweet.author_id) || 'user'}`,
            body: tweet.text,
            author: users.get(tweet.author_id) || undefined,
            url: `https://x.com/i/status/${tweet.id}`,
            publishedAt: tweet.created_at || new Date().toISOString(),
            rawCategory: 'voice',
          })
        }

        nextToken = data.meta?.next_token
        if (!nextToken || tweets.length === 0) break
      } catch (err) {
        console.warn(`[x] Fetch failed:`, err instanceof Error ? err.message : err)
        break
      }
    }

    console.log(`[x] Collected ${items.length} tweets`)
    return items
  },
}
