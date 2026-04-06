/**
 * LLM-based sentiment analysis using Alibaba Cloud Qwen (通义千问).
 * Uses the DashScope API which is OpenAI-compatible.
 *
 * Falls back to keyword-based analysis when:
 * - DASHSCOPE_API_KEY is not configured
 * - API call fails or times out
 * - Rate limit exceeded
 */

import type { FeedItem, Sentiment, Platform, PlatformSummary, Region, RegionSummary, RegionSummaryIssue, TopIssue, QuoteSnippet } from './types'
import { PLATFORM_REGION } from './types'

const DASHSCOPE_BASE = 'https://dashscope.aliyuncs.com/compatible-mode/v1'

function getApiKey(): string | undefined {
  return process.env.DASHSCOPE_API_KEY
}

function getModel(): string {
  return process.env.QWEN_MODEL || 'qwen-turbo'
}

export function isLlmAvailable(): boolean {
  return !!getApiKey()
}

interface LlmAnalysis {
  sentiment: Sentiment
  sentimentScore: number
  issueType?: string
  whyItMatters?: string
  suggestedFixProduct?: string
  suggestedFixUx?: string
  suggestedFixMessage?: string
}

const ANALYSIS_PROMPT = `You are a brand intelligence analyst for Looki, a wearable AI memory assistant device.
Analyze the following user feedback and return a JSON object with these fields:

- sentiment: "positive" | "neutral" | "negative"
- sentimentScore: float from -1.0 (very negative) to 1.0 (very positive)
- issueType: (only if negative) category like "Connectivity", "Setup/Onboarding", "Hardware/Magnet", "Privacy", "App Performance", or a custom category
- whyItMatters: (only if negative) one sentence explaining business impact
- suggestedFixProduct: (only if negative) product/engineering fix suggestion
- suggestedFixUx: (only if negative) UX/design fix suggestion
- suggestedFixMessage: (only if negative) PR/communication fix suggestion

Return ONLY the JSON object, no markdown fences or explanation.`

async function callQwen(text: string): Promise<LlmAnalysis | null> {
  const apiKey = getApiKey()
  if (!apiKey) return null

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 30000)

  try {
    const res = await fetch(`${DASHSCOPE_BASE}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: getModel(),
        messages: [
          { role: 'system', content: ANALYSIS_PROMPT },
          { role: 'user', content: `Platform feedback:\n\n${text}` },
        ],
        temperature: 0.1,
        max_tokens: 500,
      }),
      signal: controller.signal,
    })

    clearTimeout(timer)

    if (!res.ok) {
      const errBody = await res.text().catch(() => '')
      console.warn(`[qwen] API error ${res.status}: ${errBody.slice(0, 200)}`)
      return null
    }

    const data = await res.json()
    const content = data.choices?.[0]?.message?.content?.trim()
    if (!content) return null

    // Parse JSON, handling possible markdown fences
    const jsonStr = content.replace(/^```json?\s*/i, '').replace(/\s*```$/i, '')
    const parsed = JSON.parse(jsonStr)

    // Validate required fields
    if (!parsed.sentiment || typeof parsed.sentimentScore !== 'number') return null

    return {
      sentiment: parsed.sentiment as Sentiment,
      sentimentScore: Math.max(-1, Math.min(1, parsed.sentimentScore)),
      issueType: parsed.issueType || undefined,
      whyItMatters: parsed.whyItMatters || undefined,
      suggestedFixProduct: parsed.suggestedFixProduct || undefined,
      suggestedFixUx: parsed.suggestedFixUx || undefined,
      suggestedFixMessage: parsed.suggestedFixMessage || undefined,
    }
  } catch (err) {
    clearTimeout(timer)
    console.warn(`[qwen] Analysis failed:`, err instanceof Error ? err.message : err)
    return null
  }
}

/**
 * Analyze a single feed item using Qwen LLM.
 * Returns null if LLM is unavailable or fails (caller should use keyword fallback).
 */
export async function analyzeFeedItem(item: FeedItem): Promise<LlmAnalysis | null> {
  const text = `[${item.platform}] ${item.title}\n${item.summary}`
  return callQwen(text)
}

/**
 * Batch analyze feed items with rate limiting.
 * Processes items sequentially with a delay between calls to respect API limits.
 * Returns a Map of item.id -> analysis result.
 */
export async function batchAnalyze(
  items: FeedItem[],
  opts?: { delayMs?: number; maxItems?: number }
): Promise<Map<string, LlmAnalysis>> {
  const { delayMs = 500, maxItems = 50 } = opts || {}
  const results = new Map<string, LlmAnalysis>()

  if (!isLlmAvailable()) return results

  const batch = items.slice(0, maxItems)
  for (let i = 0; i < batch.length; i++) {
    const item = batch[i]
    const analysis = await analyzeFeedItem(item)
    if (analysis) {
      results.set(item.id, analysis)
    }
    // Rate limit: pause between calls
    if (i < batch.length - 1) {
      await new Promise(resolve => setTimeout(resolve, delayMs))
    }
  }

  return results
}

// ─── Platform Summarization ───

const SUMMARY_PROMPT = `You are a brand analyst for Looki, a wearable AI memory assistant.
Below are user reviews/comments from one platform. Summarize them into 2-4 concise bullet points.

Rules:
- Each bullet should be ONE short sentence (under 15 words), in the same language as most reviews
- Focus on what users care about most: praise, complaints, feature requests
- If mixed Chinese and English reviews, use Chinese for the summary
- If there are issues, the last bullet should name the top issue
- Return ONLY a JSON array of strings, e.g. ["bullet 1", "bullet 2", "bullet 3"]
- No markdown fences, no explanation`

async function callQwenSummary(platformName: string, reviewTexts: string): Promise<string[] | null> {
  const apiKey = getApiKey()
  if (!apiKey) return null

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 30000)

  try {
    const res = await fetch(`${DASHSCOPE_BASE}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: getModel(),
        messages: [
          { role: 'system', content: SUMMARY_PROMPT },
          { role: 'user', content: `Platform: ${platformName}\n\nReviews:\n${reviewTexts}` },
        ],
        temperature: 0.2,
        max_tokens: 400,
      }),
      signal: controller.signal,
    })

    clearTimeout(timer)

    if (!res.ok) return null

    const data = await res.json()
    const content = data.choices?.[0]?.message?.content?.trim()
    if (!content) return null

    const jsonStr = content.replace(/^```json?\s*/i, '').replace(/\s*```$/i, '')
    const parsed = JSON.parse(jsonStr)
    if (Array.isArray(parsed) && parsed.every((s: unknown) => typeof s === 'string')) {
      return parsed as string[]
    }
    return null
  } catch (err) {
    clearTimeout(timer)
    console.warn(`[qwen] Summary failed for ${platformName}:`, err instanceof Error ? err.message : err)
    return null
  }
}

/**
 * Generate per-platform summaries using Qwen LLM.
 * Falls back to keyword extraction when LLM is unavailable.
 */
export async function summarizePlatforms(feedsByPlatform: Map<Platform, FeedItem[]>): Promise<PlatformSummary[]> {
  const summaries: PlatformSummary[] = []

  for (const [platform, feeds] of feedsByPlatform) {
    const positive = feeds.filter(f => f.sentiment === 'positive').length
    const negative = feeds.filter(f => f.sentiment === 'negative').length
    const neutral = feeds.length - positive - negative

    // Determine overall sentiment
    let overallSentiment: Sentiment = 'neutral'
    if (positive > negative + neutral) overallSentiment = 'positive'
    else if (negative > positive) overallSentiment = 'negative'

    // Top issue
    const issues: Record<string, number> = {}
    for (const f of feeds) {
      if (f.issueType) issues[f.issueType] = (issues[f.issueType] || 0) + 1
    }
    const topIssueEntry = Object.entries(issues).sort((a, b) => b[1] - a[1])[0]

    // Try LLM summary
    let summary: string[] | null = null
    if (isLlmAvailable() && feeds.length > 0) {
      const reviewTexts = feeds
        .slice(0, 20)
        .map((f, i) => `${i + 1}. [${f.sentiment}] ${f.title}: ${f.summary}`)
        .join('\n')

      const platformNames: Record<Platform, string> = {
        youtube: 'YouTube', discord: 'Discord', amazon: 'Amazon',
        jd: 'JD.com (京东)', xiaohongshu: 'Xiaohongshu (小红书)', tmall: 'Tmall (天猫)',
        x: 'X (Twitter)', reddit: 'Reddit', tiktok: 'TikTok',
        instagram: 'Instagram', facebook: 'Facebook',
        taobao: 'Taobao (淘宝)', douyin: 'Douyin (抖音)', bilibili: 'Bilibili',
      }
      summary = await callQwenSummary(platformNames[platform], reviewTexts)
    }

    // Fallback: extract summary from feed data
    if (!summary) {
      summary = buildFallbackSummary(feeds, platform)
    }

    summaries.push({
      platform,
      region: PLATFORM_REGION[platform],
      totalItems: feeds.length,
      positive,
      negative,
      neutral,
      summary,
      topIssue: topIssueEntry ? topIssueEntry[0] : undefined,
      overallSentiment,
    })
  }

  return summaries
}

/** Keyword-based fallback summary when LLM is unavailable */
function buildFallbackSummary(feeds: FeedItem[], platform: Platform): string[] {
  if (feeds.length === 0) return ['暂无数据']

  const lines: string[] = []
  const pos = feeds.filter(f => f.sentiment === 'positive')
  const neg = feeds.filter(f => f.sentiment === 'negative')

  if (pos.length > 0) {
    const posText = pos.map(f => f.title + ' ' + f.summary).join(' ').toLowerCase()
    if (posText.includes('lightweight') || posText.includes('轻')) lines.push('用户称赞产品轻便舒适')
    else if (posText.includes('memory') || posText.includes('记忆')) lines.push('记忆助手功能获得好评')
    else if (posText.includes('design') || posText.includes('设计')) lines.push('外观设计受到认可')
    else lines.push(`${pos.length} 条正面评价`)
  }

  if (neg.length > 0) {
    const issues: Record<string, number> = {}
    for (const f of neg) {
      if (f.issueType) issues[f.issueType] = (issues[f.issueType] || 0) + 1
    }
    const top = Object.entries(issues).sort((a, b) => b[1] - a[1])[0]
    if (top) lines.push(`主要问题: ${top[0]} (${top[1]}条反馈)`)
    else lines.push(`${neg.length} 条负面反馈需关注`)
  }

  const total = feeds.length
  const posRatio = Math.round((pos.length / total) * 100)
  lines.push(`好评率 ${posRatio}%，共 ${total} 条评价`)

  return lines
}

// ═══════════════════════════════════════════════════
// Region-level Summarization (overseas / china)
// ═══════════════════════════════════════════════════

const REGION_SUMMARY_PROMPT = `You are a senior brand intelligence analyst for Looki, a wearable AI memory assistant.
Below are user reviews/comments aggregated from multiple platforms in one region.

Produce a JSON object with these fields:
- bullets: string[] — Exactly 5 bullets summarizing the TOP 5 most-praised aspects (positive themes) users love about the product. Each bullet should be a single concise sentence. Write in the dominant language of the reviews.
- quoteSnippets: string[] — 2 to 3 short representative original quotes (verbatim excerpts, under 60 chars each). Pick quotes that best illustrate the positive sentiment.

Rules:
- Focus on what users LOVE — extract the top 5 positive themes ranked by frequency/emphasis.
- Each bullet should name the praised aspect and briefly explain why users appreciate it.
- If reviews are mostly Chinese, write bullets in Chinese. If English, write in English.
- Return ONLY the JSON object. No markdown fences.`

/**
 * Stratified sampling: pick reviews proportionally from each sentiment bucket,
 * ensuring coverage of positive, neutral, and negative.
 */
function stratifiedSample(feeds: FeedItem[], maxTotal: number): FeedItem[] {
  const pos = feeds.filter(f => f.sentiment === 'positive')
  const neu = feeds.filter(f => f.sentiment === 'neutral')
  const neg = feeds.filter(f => f.sentiment === 'negative')
  const total = feeds.length
  if (total <= maxTotal) return feeds

  const pick = (arr: FeedItem[], ratio: number) => {
    const n = Math.max(1, Math.round(maxTotal * ratio))
    // Shuffle then take first n
    const shuffled = [...arr].sort(() => Math.random() - 0.5)
    return shuffled.slice(0, n)
  }

  const posRatio = pos.length / total
  const neuRatio = neu.length / total
  const negRatio = neg.length / total

  return [
    ...pick(pos, posRatio),
    ...pick(neu, neuRatio),
    ...pick(neg, negRatio),
  ].slice(0, maxTotal)
}

async function callQwenRegionSummary(region: string, reviewTexts: string): Promise<{ bullets: string[]; quoteSnippets: string[] } | null> {
  const apiKey = getApiKey()
  if (!apiKey) return null

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 45000)

  try {
    const res = await fetch(`${DASHSCOPE_BASE}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: getModel(),
        messages: [
          { role: 'system', content: REGION_SUMMARY_PROMPT },
          { role: 'user', content: `Region: ${region}\n\nReviews (stratified sample):\n${reviewTexts}` },
        ],
        temperature: 0.2,
        max_tokens: 800,
      }),
      signal: controller.signal,
    })

    clearTimeout(timer)
    if (!res.ok) return null

    const data = await res.json()
    const content = data.choices?.[0]?.message?.content?.trim()
    if (!content) return null

    const jsonStr = content.replace(/^```json?\s*/i, '').replace(/\s*```$/i, '')
    const parsed = JSON.parse(jsonStr)

    if (Array.isArray(parsed.bullets) && Array.isArray(parsed.quoteSnippets)) {
      return {
        bullets: parsed.bullets.filter((s: unknown) => typeof s === 'string').slice(0, 5),
        quoteSnippets: parsed.quoteSnippets.filter((s: unknown) => typeof s === 'string').slice(0, 3),
      }
    }
    return null
  } catch (err) {
    clearTimeout(timer)
    console.warn(`[qwen] Region summary failed for ${region}:`, err instanceof Error ? err.message : err)
    return null
  }
}

/**
 * Build a region-level intelligence summary (LLM or fallback).
 */
export async function summarizeRegion(
  region: Region,
  feeds: FeedItem[],
  regionIssues: TopIssue[],
): Promise<RegionSummary> {
  const total = feeds.length
  const pos = feeds.filter(f => f.sentiment === 'positive').length
  const neg = feeds.filter(f => f.sentiment === 'negative').length
  const posRatio = total > 0 ? Math.round((pos / total) * 100) : 0

  let overallSentiment: Sentiment = 'neutral'
  if (pos > neg + (total * 0.1)) overallSentiment = 'positive'
  else if (neg > pos) overallSentiment = 'negative'

  // Map TopIssue[] to RegionSummaryIssue[]
  const topIssues: RegionSummaryIssue[] = regionIssues.slice(0, 5).map(i => ({
    issue: i.issue,
    count: i.count,
    severity: i.severity,
  }))

  // Try LLM summary with stratified sampling
  let bullets: string[] | null = null
  let llmQuoteTexts: string[] | null = null

  if (isLlmAvailable() && feeds.length > 0) {
    const sampled = stratifiedSample(feeds, 40) // sample up to 40 for good coverage
    const reviewTexts = sampled
      .map((f, i) => `${i + 1}. [${f.platform}/${f.sentiment}] ${f.title}: ${f.summary}`)
      .join('\n')

    const result = await callQwenRegionSummary(
      region === 'overseas' ? 'Overseas (YouTube, Discord, Amazon)' : 'China (JD, Xiaohongshu, Tmall)',
      reviewTexts,
    )
    if (result) {
      bullets = result.bullets
      llmQuoteTexts = result.quoteSnippets
    }
  }

  // Fallback: rule-based summary
  if (!bullets) {
    bullets = buildFallbackRegionBullets(feeds, region)
  }

  // Build enriched quote snippets with platform metadata from actual feed data
  const quoteSnippets = buildEnrichedQuotes(feeds, llmQuoteTexts)

  return {
    region,
    bullets,
    topIssues,
    quoteSnippets,
    overallSentiment,
    totalItems: total,
    positiveRatio: posRatio,
  }
}

function buildFallbackRegionBullets(feeds: FeedItem[], region: Region): string[] {
  if (feeds.length === 0) return [region === 'china' ? '暂无数据' : 'No data available']

  const pos = feeds.filter(f => f.sentiment === 'positive')
  const isCN = region === 'china'
  const bullets: string[] = []

  // Extract top 5 positive themes via keyword matching
  const themeChecks: Array<{ keywords: string[]; en: string; cn: string }> = [
    { keywords: ['lightweight', 'light', 'comfortable', 'comfort', '轻', '舒适', '轻便'], en: 'Lightweight & comfortable — users love the wearable form factor', cn: '轻便舒适 — 用户喜爱可穿戴的佩戴体验' },
    { keywords: ['memory', 'remember', 'recall', 'playback', '记忆', '回放', '记录'], en: 'Memory assistant — reliable capture and playback of daily moments', cn: '记忆助手 — 日常时刻的可靠记录与回放' },
    { keywords: ['privacy', 'data', 'secure', 'trust', '隐私', '安全', '放心', '信任'], en: 'Privacy-first design — users trust the data handling approach', cn: '隐私优先 — 用户信赖数据处理方式' },
    { keywords: ['battery', 'charge', 'last', 'all day', '续航', '电池', '充电'], en: 'Battery life — all-day usage without anxiety', cn: '续航持久 — 全天使用无需焦虑' },
    { keywords: ['design', 'premium', 'build', 'quality', 'beautiful', '设计', '精致', '高级', '好看'], en: 'Premium build quality — design and packaging impress users', cn: '精致做工 — 外观设计和包装令人满意' },
    { keywords: ['notion', 'export', 'integration', 'notes', '笔记', '导出'], en: 'Notion integration — seamless note export workflow', cn: 'Notion 集成 — 笔记导出流程顺畅' },
    { keywords: ['easy', 'simple', 'intuitive', '简单', '方便', '好用', '易用'], en: 'Easy to use — intuitive setup and daily operation', cn: '简单好用 — 设置和日常操作都很直观' },
  ]

  const posText = pos.map(f => `${f.title} ${f.summary}`).join(' ').toLowerCase()
  for (const theme of themeChecks) {
    if (bullets.length >= 5) break
    if (theme.keywords.some(kw => posText.includes(kw))) {
      bullets.push(isCN ? theme.cn : theme.en)
    }
  }

  // Pad to 5 if needed
  if (bullets.length === 0) {
    bullets.push(isCN ? '用户对产品整体满意度较高' : 'Users show generally positive satisfaction')
  }
  const total = feeds.length
  const posRatio = Math.round((pos.length / total) * 100)
  while (bullets.length < 5) {
    bullets.push(isCN ? `好评率 ${posRatio}%，共 ${total} 条评价` : `${posRatio}% positive across ${total} reviews`)
    break
  }

  return bullets.slice(0, 5)
}

/**
 * Build enriched quote snippets with platform metadata.
 * If LLM returned quote texts, try to match them back to actual feed items
 * for accurate metadata. Otherwise, pick representative feeds directly.
 */
function buildEnrichedQuotes(feeds: FeedItem[], llmQuoteTexts: string[] | null): QuoteSnippet[] {
  if (feeds.length === 0) return []

  // If LLM returned quote texts, try to match back to real feed items
  if (llmQuoteTexts && llmQuoteTexts.length > 0) {
    const quotes: QuoteSnippet[] = []
    for (const qt of llmQuoteTexts) {
      const qtLower = qt.toLowerCase()
      // Find the best matching feed item
      const match = feeds.find(f => {
        const text = `${f.title} ${f.summary}`.toLowerCase()
        return text.includes(qtLower) || qtLower.includes(f.summary.toLowerCase().slice(0, 30))
      })
      if (match) {
        quotes.push({
          text: qt.length > 80 ? qt.slice(0, 77) + '…' : qt,
          platform: match.platform,
          source: match.source,
          sourceUrl: match.sourceUrl,
          publishedAt: match.publishedAt,
        })
      }
      // Unmatched quotes are dropped — never fake the source attribution
    }
    return quotes.slice(0, 3)
  }

  // Fallback: pick representative feeds directly
  const quotes: QuoteSnippet[] = []
  const pos = feeds.filter(f => f.sentiment === 'positive')
  const neg = feeds.filter(f => f.sentiment === 'negative')

  const addQuote = (f: FeedItem) => {
    const text = f.summary || f.title
    quotes.push({
      text: text.length > 80 ? text.slice(0, 77) + '…' : text,
      platform: f.platform,
      source: f.source,
      sourceUrl: f.sourceUrl,
      publishedAt: f.publishedAt,
    })
  }

  if (pos.length > 0) addQuote(pos[0])
  if (neg.length > 0) addQuote(neg[0])
  if (feeds.length > 2 && quotes.length < 3) {
    addQuote(feeds[Math.floor(feeds.length / 2)])
  }

  return quotes.slice(0, 3)
}
