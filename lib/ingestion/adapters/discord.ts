import type { SourceAdapter, RawItem } from '../types'

/**
 * Discord Bot API adapter — guild auto-discovery with full thread/forum support.
 *
 * Requires:
 *   DISCORD_BOT_TOKEN        — Bot token
 *   DISCORD_GUILD_ID         — Guild (server) ID to auto-enumerate channels
 *
 * Optional:
 *   DISCORD_CHANNEL_IDS      — Comma-separated channel IDs (skip auto-discovery)
 *   DISCORD_MAX_MESSAGES     — Max messages per channel (default 800)
 *   DISCORD_INCLUDE_THREADS  — "true" to read active + archived threads (default "true")
 *   DISCORD_KEYWORD_FILTER   — "true" to require keyword match (default "false")
 *   DISCORD_MAX_THREADS_PER_CHANNEL — Max archived threads per channel (default 100)
 *   DISCORD_MAX_THREAD_MESSAGES     — Max messages per thread (default 200)
 *
 * Thread coverage (all with full pagination):
 *   - GET /guilds/{id}/threads/active
 *   - GET /channels/{id}/threads/archived/public   (paginated with `before`)
 *   - GET /channels/{id}/threads/archived/private   (paginated with `before`, graceful 403)
 *   - GET /channels/{id}/users/@me/threads/archived/private (paginated)
 */

const DISCORD_API = 'https://discord.com/api/v10'
const PAGE_LIMIT = 100
const PAGE_DELAY_MS = 500
const THREAD_DELAY_MS = 300

// Channel types
const GUILD_TEXT = 0
const GUILD_ANNOUNCEMENT = 5
const GUILD_FORUM = 15
const GUILD_PUBLIC_THREAD = 11
const GUILD_PRIVATE_THREAD = 12
const GUILD_ANNOUNCEMENT_THREAD = 10

const PRIORITY_KEYWORDS = [
  'looki', 'product', 'review', 'feedback', 'support', 'help',
  'bug', 'issue', 'general', 'chat', 'discussion', 'showcase',
  'qa', '讨论', '反馈', '问题',
]

function getBotToken(): string | undefined { return process.env.DISCORD_BOT_TOKEN }
function getGuildId(): string | undefined { return process.env.DISCORD_GUILD_ID }

function getExplicitChannelIds(): string[] {
  const raw = process.env.DISCORD_CHANNEL_IDS || ''
  return raw.split(',').map(s => s.trim()).filter(Boolean)
}

function getMaxMessages(): number {
  const env = process.env.DISCORD_MAX_MESSAGES
  if (env) { const n = parseInt(env, 10); if (!isNaN(n) && n > 0) return n }
  return 800
}

function getMaxThreadsPerChannel(): number {
  const env = process.env.DISCORD_MAX_THREADS_PER_CHANNEL
  if (env) { const n = parseInt(env, 10); if (!isNaN(n) && n > 0) return n }
  return 100
}

function getMaxThreadMessages(): number {
  const env = process.env.DISCORD_MAX_THREAD_MESSAGES
  if (env) { const n = parseInt(env, 10); if (!isNaN(n) && n > 0) return n }
  return 200
}

function shouldIncludeThreads(): boolean {
  return (process.env.DISCORD_INCLUDE_THREADS || 'true').toLowerCase() !== 'false'
}

function shouldFilterKeywords(): boolean {
  return (process.env.DISCORD_KEYWORD_FILTER || 'false').toLowerCase() === 'true'
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

interface DiscordChannel {
  id: string
  name: string
  type: number
  parent_id?: string | null
  topic?: string | null
}

interface DiscordThread {
  id: string
  name: string
  type: number
  parent_id?: string
  message_count?: number
  thread_metadata?: {
    archived?: boolean
    archive_timestamp?: string
  }
}

interface DiscordMessage {
  id: string
  content: string
  author: { username: string; bot?: boolean }
  timestamp: string
}

interface ArchivedThreadsResponse {
  threads: DiscordThread[]
  has_more?: boolean
}

// ─── API Helpers ───

async function discordGet<T>(path: string, token: string): Promise<T | null> {
  const res = await fetch(`${DISCORD_API}${path}`, {
    headers: { Authorization: `Bot ${token}` },
  })
  if (res.status === 403 || res.status === 404) return null
  if (!res.ok) throw new Error(`Discord API ${path} → ${res.status}: ${res.statusText}`)
  return res.json()
}

async function fetchGuildName(guildId: string, token: string): Promise<string> {
  try {
    const data = await discordGet<{ name: string }>(`/guilds/${guildId}`, token)
    return data?.name || guildId
  } catch { return guildId }
}

async function fetchGuildChannels(guildId: string, token: string): Promise<DiscordChannel[]> {
  const data = await discordGet<DiscordChannel[]>(`/guilds/${guildId}/channels`, token)
  return data || []
}

// ─── Thread Discovery with Full Pagination ───

async function fetchActiveThreads(guildId: string, token: string): Promise<DiscordThread[]> {
  const data = await discordGet<{ threads: DiscordThread[] }>(`/guilds/${guildId}/threads/active`, token)
  return data?.threads || []
}

/**
 * Paginate archived threads for a channel.
 * Uses `before` parameter (ISO8601 archive_timestamp) to page through results.
 */
async function fetchArchivedThreadsPaginated(
  channelId: string,
  endpoint: string,
  token: string,
  maxThreads: number,
): Promise<DiscordThread[]> {
  const all: DiscordThread[] = []
  let before: string | undefined

  while (all.length < maxThreads) {
    let url = `/channels/${channelId}/${endpoint}?limit=50`
    if (before) url += `&before=${before}`

    const data = await discordGet<ArchivedThreadsResponse>(url, token)
    if (!data || !data.threads || data.threads.length === 0) break

    all.push(...data.threads)

    // Advance cursor: use the oldest thread's archive_timestamp
    const lastThread = data.threads[data.threads.length - 1]
    const archiveTs = lastThread.thread_metadata?.archive_timestamp
    if (!archiveTs || !data.has_more) break

    before = archiveTs
    await delay(THREAD_DELAY_MS)
  }

  return all.slice(0, maxThreads)
}

/**
 * Collect all threads: active guild-wide + archived per-channel (fully paginated).
 * Deduplicates by thread ID.
 */
async function collectAllThreads(
  guildId: string,
  channelIds: string[],
  token: string,
): Promise<{ threads: DiscordThread[]; stats: { active: number; archivedPublic: number; archivedPrivate: number } }> {
  const seen = new Set<string>()
  const threads: DiscordThread[] = []
  const maxPerChannel = getMaxThreadsPerChannel()

  const add = (list: DiscordThread[]) => {
    for (const t of list) {
      if (!seen.has(t.id)) { seen.add(t.id); threads.push(t) }
    }
  }

  // 1. Active threads (guild-wide, single call)
  const active = await fetchActiveThreads(guildId, token)
  add(active)
  const stats = { active: active.length, archivedPublic: 0, archivedPrivate: 0 }
  console.log(`[discord] Active threads: ${active.length}`)

  // 2. Archived threads per channel — fully paginated
  for (const chId of channelIds) {
    // Public archived
    try {
      const pub = await fetchArchivedThreadsPaginated(chId, 'threads/archived/public', token, maxPerChannel)
      add(pub)
      stats.archivedPublic += pub.length
      if (pub.length > 0) console.log(`[discord] Channel ${chId}: ${pub.length} archived public threads`)
    } catch (err) {
      console.warn(`[discord] Channel ${chId}: archived public threads error:`, err instanceof Error ? err.message : err)
    }

    // Private archived (requires MANAGE_THREADS — graceful 403)
    try {
      const priv = await fetchArchivedThreadsPaginated(chId, 'threads/archived/private', token, maxPerChannel)
      add(priv)
      stats.archivedPrivate += priv.length
      if (priv.length > 0) console.log(`[discord] Channel ${chId}: ${priv.length} archived private threads`)
    } catch (err) {
      // 403 is expected for private threads without MANAGE_THREADS
      console.log(`[discord] Channel ${chId}: archived private threads skipped (${err instanceof Error ? err.message : 'no permission'})`)
    }

    // Bot's own archived private threads
    try {
      const myPriv = await fetchArchivedThreadsPaginated(chId, 'users/@me/threads/archived/private', token, maxPerChannel)
      add(myPriv)
      // Count under archivedPrivate
      stats.archivedPrivate += myPriv.length
    } catch { /* skip silently */ }

    await delay(THREAD_DELAY_MS)
  }

  console.log(`[discord] Thread totals: ${stats.active} active, ${stats.archivedPublic} archived public, ${stats.archivedPrivate} archived private, ${threads.length} unique`)
  return { threads, stats }
}

// ─── Channel Discovery ───

function discoverChannels(channels: DiscordChannel[]): Array<{ id: string; name: string; type: number }> {
  const textTypes = new Set([GUILD_TEXT, GUILD_ANNOUNCEMENT, GUILD_FORUM])
  const readable = channels.filter(ch => textTypes.has(ch.type))

  const scored = readable.map(ch => {
    const nameLower = ch.name.toLowerCase()
    const topicLower = (ch.topic || '').toLowerCase()
    const matchCount = PRIORITY_KEYWORDS.filter(
      kw => nameLower.includes(kw) || topicLower.includes(kw)
    ).length
    return { id: ch.id, name: ch.name, type: ch.type, score: matchCount }
  })

  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
  return scored.map(ch => ({ id: ch.id, name: ch.name, type: ch.type }))
}

// ─── Message Fetching ───

async function fetchChannelMessages(
  channelId: string, token: string, maxMessages: number,
): Promise<DiscordMessage[]> {
  const all: DiscordMessage[] = []
  let before: string | undefined

  while (all.length < maxMessages) {
    const limit = Math.min(PAGE_LIMIT, maxMessages - all.length)
    let url = `${DISCORD_API}/channels/${channelId}/messages?limit=${limit}`
    if (before) url += `&before=${before}`

    const res = await fetch(url, { headers: { Authorization: `Bot ${token}` } })
    if (res.status === 403) break
    if (!res.ok) throw new Error(`Discord API ${res.status}: ${res.statusText}`)

    const messages: DiscordMessage[] = await res.json()
    if (messages.length === 0) break

    all.push(...messages)
    before = messages[messages.length - 1].id
    if (messages.length < limit) break
    if (all.length < maxMessages) await delay(PAGE_DELAY_MS)
  }

  return all
}

// ─── Message → RawItem ───

function processMessages(
  messages: DiscordMessage[],
  label: string,
  channelId: string,
  guildId: string,
  seenIds: Set<string>,
  useKeywordFilter: boolean,
  keywordsLower: string[],
): RawItem[] {
  const items: RawItem[] = []
  for (const msg of messages) {
    if (seenIds.has(msg.id)) continue
    seenIds.add(msg.id)
    if (msg.author.bot) continue
    if (!msg.content?.trim()) continue
    if (msg.content.startsWith('/') || msg.content.startsWith('!')) continue

    if (useKeywordFilter) {
      const lower = msg.content.toLowerCase()
      if (!keywordsLower.some(kw => lower.includes(kw))) continue
    }

    items.push({
      rawId: msg.id,
      platform: 'discord',
      title: label,
      body: msg.content,
      author: msg.author.username,
      url: `https://discord.com/channels/${guildId}/${channelId}/${msg.id}`,
      publishedAt: msg.timestamp,
      rawCategory: 'voice',
    })
  }
  return items
}

// ─── Adapter ───

export const discordAdapter: SourceAdapter = {
  name: 'discord',
  priority: 'A',
  description: 'Discord Bot API — guild auto-discovery + active/archived threads with pagination (env: DISCORD_BOT_TOKEN + DISCORD_GUILD_ID)',
  requiresAuth: true,

  isAvailable(): boolean {
    return !!getBotToken() && (!!getGuildId() || getExplicitChannelIds().length > 0)
  },

  async fetch(keywords: string[]): Promise<RawItem[]> {
    const token = getBotToken()
    if (!token) throw new Error('DISCORD_BOT_TOKEN not set')

    const guildId = getGuildId()
    const explicitIds = getExplicitChannelIds()
    const maxMessages = getMaxMessages()
    const maxThreadMessages = getMaxThreadMessages()
    const includeThreads = shouldIncludeThreads()
    const useKeywordFilter = shouldFilterKeywords()
    const keywordsLower = keywords.map(k => k.toLowerCase())

    // Resolve channels
    let channels: Array<{ id: string; name: string; type: number }> = []

    if (explicitIds.length > 0) {
      channels = explicitIds.map(id => ({ id, name: id, type: GUILD_TEXT }))
      console.log(`[discord] Using ${explicitIds.length} explicit channel IDs`)
    } else if (guildId) {
      const guildName = await fetchGuildName(guildId, token)
      console.log(`[discord] Auto-discovering channels from guild "${guildName}" (${guildId})...`)
      const guildChannels = await fetchGuildChannels(guildId, token)
      channels = discoverChannels(guildChannels)
      console.log(`[discord] Discovered ${channels.length} readable channels: ${channels.map(c => `#${c.name}`).join(', ')}`)
    } else {
      throw new Error('Either DISCORD_GUILD_ID or DISCORD_CHANNEL_IDS must be set')
    }

    const items: RawItem[] = []
    const seenIds = new Set<string>()
    const resolvedGuildId = guildId || '_'

    // 1. Fetch messages from each channel
    for (const ch of channels) {
      try {
        console.log(`[discord] Fetching #${ch.name} (${ch.id}), max ${maxMessages}...`)
        const messages = await fetchChannelMessages(ch.id, token, maxMessages)
        const processed = processMessages(messages, `Discord · #${ch.name}`, ch.id, resolvedGuildId, seenIds, useKeywordFilter, keywordsLower)
        items.push(...processed)
        console.log(`[discord] #${ch.name}: ${messages.length} msgs → ${processed.length} items`)
      } catch (err) {
        console.warn(`[discord] Error reading #${ch.name}:`, err)
      }
      await delay(PAGE_DELAY_MS)
    }

    // 2. Fetch threads (active + archived, fully paginated)
    if (includeThreads && guildId) {
      const channelIds = channels.map(c => c.id)
      const { threads } = await collectAllThreads(guildId, channelIds, token)
      const threadTypes = new Set([GUILD_PUBLIC_THREAD, GUILD_PRIVATE_THREAD, GUILD_ANNOUNCEMENT_THREAD])
      const readable = threads.filter(t => threadTypes.has(t.type))

      let threadItemCount = 0
      for (const thread of readable) {
        try {
          const messages = await fetchChannelMessages(thread.id, token, maxThreadMessages)
          const processed = processMessages(messages, `Discord · 🧵 ${thread.name}`, thread.id, guildId, seenIds, useKeywordFilter, keywordsLower)
          items.push(...processed)
          threadItemCount += processed.length
        } catch (err) {
          console.warn(`[discord] Error reading thread "${thread.name}":`, err)
        }
        await delay(THREAD_DELAY_MS)
      }
      console.log(`[discord] Threads: ${readable.length} read → ${threadItemCount} items`)
    }

    console.log(`[discord] Total items collected: ${items.length}`)
    return items
  },
}
