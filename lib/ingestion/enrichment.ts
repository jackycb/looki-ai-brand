import type { FeedItem, Sentiment } from './types'
import { isLlmAvailable, batchAnalyze } from './llm-analysis'

// ─── Keyword-based sentiment + issue classification (fallback) ───

const POSITIVE_SIGNALS = [
  'love', 'great', 'amazing', 'excellent', 'impressive', 'beautiful',
  'lightweight', 'praise', 'best', 'fantastic', 'solid', 'smooth',
  'innovative', 'recommend', 'perfect', 'useful', 'helpful', 'cool',
  'premium', 'comfortable', 'natural', 'seamless', 'accurate', 'trust',
  '好', '棒', '赞', '不错', '喜欢', '好用', '推荐', '惊喜', '方便',
  '满意', '精致', '实用', '高级', '舒适', '放心',
]

const NEGATIVE_SIGNALS = [
  'broken', 'terrible', 'worst', 'hate', 'disappointing', 'frustrated',
  'bug', 'issue', 'problem', 'fail', 'useless', 'poor', 'slow',
  'disconnect', 'crash', 'confusing', 'waste', 'weak', 'annoying',
  'drop', 'timeout', 'nightmare', 'vague', 'unreliable',
  '差', '烂', '坏', '问题', '失望', '难用', '卡顿', '断连', '垃圾',
  '折腾', '不稳定', '掉', '断',
]

const ISSUE_CATEGORIES: Record<string, { keywords: string[]; fixes: { product: string; ux: string; message: string } }> = {
  'Connectivity': {
    keywords: ['bluetooth', 'disconnect', 'sync', 'connection', 'pair', 'wifi', 'timeout', 'drop', '蓝牙', '断连', '连接', '同步'],
    fixes: {
      product: 'Implement BLE connection retry with exponential backoff; test across Android 12-14 and iOS 17+',
      ux: 'Add real-time sync status indicator in app; show estimated sync time for long recordings',
      message: 'Acknowledge connectivity reports publicly; share firmware update roadmap with specific fix dates',
    },
  },
  'Setup / Onboarding': {
    keywords: ['setup', 'onboarding', 'pairing', 'first-time', 'instructions', 'confusing', 'guide', '设置', '配对', '引导', '说明'],
    fixes: {
      product: 'Add auto-discovery mode that starts pairing automatically on first power-on',
      ux: 'Replace text instructions with step-by-step animated walkthrough; add "I\'m stuck" escape hatch',
      message: 'Create 60-second quick-start video; pin setup FAQ in community channels',
    },
  },
  'Hardware / Magnet': {
    keywords: ['magnet', 'clip', 'fell', 'fall', 'weak', 'attachment', 'build', '磁铁', '磁吸', '掉', '夹'],
    fixes: {
      product: 'Increase magnet strength 40% in next hardware revision; design sport clip accessory',
      ux: 'Add "active mode" in app that warns if device movement suggests loose attachment',
      message: 'Offer free sport clip to early adopters who report magnet issues; frame as use-case expansion',
    },
  },
  'Privacy': {
    keywords: ['privacy', 'recording', 'data', 'security', 'consent', 'indicator', '隐私', '安全', '录音', '指示灯'],
    fixes: {
      product: 'Add hardware recording LED that cannot be disabled; implement on-device processing pipeline',
      ux: 'Show recording timeline in app with one-tap delete; add daily privacy summary notification',
      message: 'Publish transparent data handling whitepaper; get third-party privacy audit certification',
    },
  },
  'App Performance': {
    keywords: ['crash', 'slow', 'lag', 'freeze', 'loading', 'export', 'app', '慢', '卡', '崩溃', '加载'],
    fixes: {
      product: 'Profile and optimize recording export pipeline; implement background sync',
      ux: 'Add loading progress indicators; implement offline mode for recent recordings',
      message: 'Communicate app update cadence; share performance benchmarks in release notes',
    },
  },
}

function scoreSentiment(text: string): { sentiment: Sentiment; score: number } {
  const lower = text.toLowerCase()
  let pos = 0, neg = 0
  for (const w of POSITIVE_SIGNALS) if (lower.includes(w)) pos++
  for (const w of NEGATIVE_SIGNALS) if (lower.includes(w)) neg++

  const total = pos + neg || 1
  const score = (pos - neg) / total // -1 to 1

  if (pos > neg + 1) return { sentiment: 'positive', score: Math.min(score, 1) }
  if (neg > pos + 1) return { sentiment: 'negative', score: Math.max(score, -1) }
  if (pos > neg) return { sentiment: 'positive', score }
  if (neg > pos) return { sentiment: 'negative', score }
  return { sentiment: 'neutral', score: 0 }
}

function detectIssue(text: string): { category: string; fixes: { product: string; ux: string; message: string } } | null {
  const lower = text.toLowerCase()
  for (const [cat, cfg] of Object.entries(ISSUE_CATEGORIES)) {
    for (const kw of cfg.keywords) {
      if (lower.includes(kw)) return { category: cat, fixes: cfg.fixes }
    }
  }
  return null
}

/** Enrich a single feed item with keyword-based analysis (fallback) */
function enrichItemKeyword(item: FeedItem): FeedItem {
  const text = `${item.title} ${item.summary}`
  const { sentiment, score } = scoreSentiment(text)

  const enriched: FeedItem = {
    ...item,
    sentiment,
    sentimentScore: score,
  }

  if (sentiment === 'negative') {
    const issue = detectIssue(text)
    if (issue) {
      enriched.issueType = issue.category
      enriched.whyItMatters = `Users report ${issue.category.toLowerCase()} problems that directly impact first-use experience and retention`
      enriched.suggestedFixProduct = issue.fixes.product
      enriched.suggestedFixUx = issue.fixes.ux
      enriched.suggestedFixMessage = issue.fixes.message
    }
  }

  return enriched
}

/**
 * Enrich a batch of feed items.
 * Uses Qwen LLM when available (DASHSCOPE_API_KEY set), falls back to keyword analysis.
 */
export async function enrichFeedsAsync(items: FeedItem[]): Promise<FeedItem[]> {
  if (!isLlmAvailable()) {
    console.log('[enrichment] Qwen not configured, using keyword analysis')
    return items.map(enrichItemKeyword)
  }

  console.log(`[enrichment] Using Qwen LLM for ${items.length} items`)

  // LLM analysis with rate limiting
  const analyses = await batchAnalyze(items, {
    delayMs: 600,  // ~100 requests/min, well under Qwen limits
    maxItems: 50,
  })

  return items.map(item => {
    const llmResult = analyses.get(item.id)
    if (llmResult) {
      return {
        ...item,
        sentiment: llmResult.sentiment,
        sentimentScore: llmResult.sentimentScore,
        issueType: llmResult.issueType,
        whyItMatters: llmResult.whyItMatters,
        suggestedFixProduct: llmResult.suggestedFixProduct,
        suggestedFixUx: llmResult.suggestedFixUx,
        suggestedFixMessage: llmResult.suggestedFixMessage,
      }
    }
    // Fallback to keyword for items where LLM failed
    return enrichItemKeyword(item)
  })
}

/** Synchronous keyword-only enrichment (for backward compatibility) */
export function enrichFeeds(items: FeedItem[]): FeedItem[] {
  return items.map(enrichItemKeyword)
}

/** Check if a feed item already has valid enrichment data */
function hasEnrichment(item: FeedItem): boolean {
  return (
    item.sentiment !== undefined &&
    item.sentiment !== null &&
    typeof item.sentimentScore === 'number' &&
    !isNaN(item.sentimentScore)
  )
}

/**
 * Safe enrichment: only enrich items that are missing analysis fields.
 * Preserves existing LLM/async analysis from cache — never downgrades.
 */
export function enrichFeedsSafe(items: FeedItem[]): FeedItem[] {
  return items.map(item => {
    if (hasEnrichment(item)) return item
    return enrichItemKeyword(item)
  })
}
