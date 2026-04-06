/**
 * Server-side fetch scheduler.
 * Runs adapter fetch cycle at a configurable interval (default 120 min / 2 hours).
 * Uses a module-level singleton to prevent duplicate concurrent fetches.
 * Supports Qwen LLM enrichment when DASHSCOPE_API_KEY is configured.
 */

import { SEARCH_KEYWORDS, SEARCH_KEYWORDS_CN } from './config'
import { getAvailableAdapters } from './adapters/registry'
import { normalizeAll } from './normalize'
import { enrichFeeds } from './enrichment'
import { enrichFeedsAsync } from './enrichment'
import { isLlmAvailable } from './llm-analysis'
import { writeCache } from './cache'
import type { Platform } from './types'

/** Fetch interval: configurable via env, default 120 minutes (2 hours) */
const FETCH_INTERVAL_MS = parseInt(process.env.FETCH_INTERVAL_MIN || '120', 10) * 60 * 1000

/** Per-platform rate limit tracking */
const platformLastFetch: Record<string, number> = {}
const PLATFORM_MIN_INTERVAL_MS = 10 * 60 * 1000 // Min 10 min between fetches per platform

let isFetching = false
let lastFetchAt: string | null = null
let timer: ReturnType<typeof setInterval> | null = null
let fetchLog: Array<{ platform: Platform; count: number; error?: string; at: string; llm: boolean }> = []

/** Check if a platform can be fetched (rate limit) */
function canFetchPlatform(platform: Platform): boolean {
  const last = platformLastFetch[platform] || 0
  return Date.now() - last >= PLATFORM_MIN_INTERVAL_MS
}

/** Get appropriate keywords for a platform */
function getKeywords(platform: Platform): string[] {
  const cnPlatforms: Platform[] = ['jd', 'xiaohongshu', 'tmall', 'taobao', 'douyin', 'bilibili']
  if (cnPlatforms.includes(platform)) {
    return [...SEARCH_KEYWORDS_CN, ...SEARCH_KEYWORDS.slice(0, 2)]
  }
  return SEARCH_KEYWORDS
}

/** Run one fetch cycle across all available adapters */
async function runFetchCycle(): Promise<void> {
  if (isFetching) {
    console.log('[scheduler] Fetch already in progress, skipping')
    return
  }

  const adapters = getAvailableAdapters()
  if (adapters.length === 0) {
    console.log('[scheduler] No adapters available')
    return
  }

  isFetching = true
  const cycleStart = new Date().toISOString()
  const useLlm = isLlmAvailable()
  console.log(`[scheduler] Starting fetch cycle at ${cycleStart} (LLM: ${useLlm ? 'Qwen' : 'keyword'})`)

  for (const adapter of adapters) {
    // Per-platform rate limiting
    if (!canFetchPlatform(adapter.name)) {
      console.log(`[scheduler] ${adapter.name}: rate limited, skipping`)
      continue
    }

    try {
      const keywords = getKeywords(adapter.name)
      const raw = await adapter.fetch(keywords)
      const normalized = normalizeAll(raw, 'live')

      // Use async LLM enrichment when available, else keyword fallback
      const enriched = useLlm
        ? await enrichFeedsAsync(normalized)
        : enrichFeeds(normalized)

      writeCache(adapter.name, enriched)
      platformLastFetch[adapter.name] = Date.now()

      const entry = { platform: adapter.name, count: enriched.length, at: cycleStart, llm: useLlm }
      fetchLog = [entry, ...fetchLog.filter(e => e.platform !== adapter.name)].slice(0, 20)
      console.log(`[scheduler] ${adapter.name}: ${enriched.length} items cached`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      console.error(`[scheduler] ${adapter.name} failed: ${msg}`)
      fetchLog = [
        { platform: adapter.name, count: 0, error: msg, at: cycleStart, llm: useLlm },
        ...fetchLog.filter(e => e.platform !== adapter.name),
      ].slice(0, 20)
    }
  }

  lastFetchAt = cycleStart
  isFetching = false
  console.log(`[scheduler] Fetch cycle complete`)
}

/** Start the scheduler (idempotent — safe to call multiple times) */
export function ensureSchedulerRunning(): void {
  if (timer) return
  const mins = FETCH_INTERVAL_MS / 60000
  console.log(`[scheduler] Starting auto-fetch every ${mins} minutes`)
  // Run immediately on first call
  runFetchCycle()
  timer = setInterval(runFetchCycle, FETCH_INTERVAL_MS)
}

/** Get scheduler status */
export function getSchedulerStatus(): {
  running: boolean
  isFetching: boolean
  lastFetchAt: string | null
  intervalMinutes: number
  llmEnabled: boolean
  log: typeof fetchLog
} {
  return {
    running: timer !== null,
    isFetching,
    lastFetchAt,
    intervalMinutes: FETCH_INTERVAL_MS / 60000,
    llmEnabled: isLlmAvailable(),
    log: fetchLog,
  }
}

/** Trigger an immediate fetch (debounced) */
export async function triggerFetch(): Promise<void> {
  await runFetchCycle()
}
