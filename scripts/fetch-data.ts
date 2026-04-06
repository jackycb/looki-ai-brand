/**
 * CLI: Fetch real data from available adapters → normalize → enrich → cache as JSON.
 *
 * Uses the SAME enrichment pipeline as the server-side scheduler:
 *   - Qwen LLM when DASHSCOPE_API_KEY is set
 *   - Keyword fallback otherwise
 *
 * Usage:
 *   npx tsx scripts/fetch-data.ts
 *   npx tsx scripts/fetch-data.ts --platform youtube
 */

// Load .env.local (Next.js does this automatically for dev server, but not for standalone scripts)
import { loadEnvConfig } from '@next/env'
loadEnvConfig(process.cwd())

import { SEARCH_KEYWORDS, SEARCH_KEYWORDS_CN } from '../lib/ingestion/config'
import { allAdapters, getAdapterStatus } from '../lib/ingestion/adapters/registry'
import { normalizeAll } from '../lib/ingestion/normalize'
import { enrichFeedsAsync } from '../lib/ingestion/enrichment'
import { isLlmAvailable } from '../lib/ingestion/llm-analysis'
import { writeCache, readCache } from '../lib/ingestion/cache'
import type { Platform } from '../lib/ingestion/types'

/** Get appropriate keywords for a platform — same logic as scheduler */
function getKeywords(platform: Platform): string[] {
  const cnPlatforms: Platform[] = ['jd', 'xiaohongshu', 'tmall', 'taobao', 'douyin', 'bilibili']
  if (cnPlatforms.includes(platform)) {
    return [...SEARCH_KEYWORDS_CN, ...SEARCH_KEYWORDS.slice(0, 2)]
  }
  return SEARCH_KEYWORDS
}

async function main() {
  const args = process.argv.slice(2)
  const platformFilter = args.includes('--platform')
    ? args[args.indexOf('--platform') + 1] as Platform
    : undefined

  const useLlm = isLlmAvailable()

  console.log('\n╔══════════════════════════════════════════╗')
  console.log('║   Looki Intelligence — Data Fetcher      ║')
  console.log('╚══════════════════════════════════════════╝\n')
  console.log(`Enrichment: ${useLlm ? 'Qwen LLM' : 'keyword fallback'}\n`)

  const status = getAdapterStatus()
  console.log('Adapter Status:')
  for (const s of status) {
    const icon = s.available ? '✓' : '✗'
    const color = s.available ? '\x1b[32m' : '\x1b[90m'
    console.log(`  ${color}${icon}\x1b[0m ${s.name.padEnd(14)} [${s.priority}] ${s.description}`)
  }

  const available = status.filter(s => s.available)
  if (available.length === 0) {
    console.log('\n⚠  No adapters available. Set YOUTUBE_API_KEY or DISCORD_BOT_TOKEN in .env.local')
    console.log('   The page will use sample data from data/samples/.\n')
    process.exit(0)
  }

  console.log()

  const adapters = platformFilter
    ? allAdapters.filter(a => a.name === platformFilter)
    : allAdapters

  let totalItems = 0

  for (const adapter of adapters) {
    if (!adapter.isAvailable()) {
      const cached = readCache(adapter.name)
      console.log(`⏩ ${adapter.name.padEnd(14)} skipped — not connected${cached ? ` (${cached.length} in cache)` : ''}`)
      continue
    }

    console.log(`🔄 ${adapter.name.padEnd(14)} fetching...`)
    try {
      const keywords = getKeywords(adapter.name)
      const raw = await adapter.fetch(keywords)
      console.log(`   ${raw.length} raw items`)

      const normalized = normalizeAll(raw, 'live')
      console.log(`   ${normalized.length} normalized`)

      // Use async LLM enrichment when available — same as scheduler
      const enriched = await enrichFeedsAsync(normalized)
      writeCache(adapter.name, enriched)

      const pos = enriched.filter(i => i.sentiment === 'positive').length
      const neg = enriched.filter(i => i.sentiment === 'negative').length
      const neu = enriched.filter(i => i.sentiment === 'neutral').length
      console.log(`   ${enriched.length} cached  [+${pos} ~${neu} -${neg}] (${useLlm ? 'LLM' : 'keyword'})`)
      totalItems += enriched.length
    } catch (err) {
      console.error(`   ✗ ${err instanceof Error ? err.message : err}`)
    }
    console.log()
  }

  console.log(`Done. ${totalItems} items cached → data/cache/ (enrichment: ${useLlm ? 'Qwen LLM' : 'keyword'})`)
  console.log('Set DATA_MODE=real in .env.local to use in the UI.\n')
}

main().catch(console.error)
