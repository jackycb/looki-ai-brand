import type { FeedItem, Platform, Sentiment, SourceStatus, WallData, NegativeInsight, PositiveTheme, WallKpi, RegionFeeds, TopIssue, GeoPoint, RegionSummaries } from './types'
import { PLATFORM_REGION } from './types'
import { getDataMode } from './config'
import { readAllCached, readAllSamples, validateItems, getGlobalLastFetchedAt } from './cache'
import { enrichFeedsSafe } from './enrichment'
import { summarizePlatforms, summarizeRegion } from './llm-analysis'

/** All platforms that have adapters or sample data — single source of truth */
export const ALL_PLATFORMS: Platform[] = [
  'youtube', 'discord', 'x', 'amazon', 'jd', 'xiaohongshu', 'tmall',
  'reddit', 'tiktok', 'instagram', 'facebook', 'taobao', 'douyin', 'bilibili',
]

// ─── Source Status ───

function buildSourceStatus(feeds: FeedItem[]): SourceStatus[] {
  return ALL_PLATFORMS.map(p => {
    const platformFeeds = feeds.filter(f => f.platform === p)
    const liveCount = platformFeeds.filter(f => f.origin === 'live').length
    const cachedCount = platformFeeds.filter(f => f.origin === 'cached_live').length
    const sampleCount = platformFeeds.filter(f => f.origin === 'sample').length

    let status: SourceStatus['status']
    if (liveCount > 0) status = 'live'
    else if (cachedCount > 0) status = 'cached'
    else if (sampleCount > 0) status = 'sample'
    else status = 'unavailable'

    return { platform: p, status, itemCount: platformFeeds.length }
  })
}

// ─── KPIs ───

function computeKpis(feeds: FeedItem[]): WallKpi[] {
  const total = feeds.length
  const positive = feeds.filter(f => f.sentiment === 'positive').length
  const negative = feeds.filter(f => f.sentiment === 'negative').length
  const posRatio = total > 0 ? Math.round((positive / total) * 100) : 0
  const negRatio = total > 0 ? Math.round((negative / total) * 100) : 0

  const issueCounts: Record<string, number> = {}
  for (const f of feeds) {
    if (f.sentiment === 'negative' && f.issueType) {
      issueCounts[f.issueType] = (issueCounts[f.issueType] || 0) + 1
    }
  }
  const topIssue = Object.entries(issueCounts).sort((a, b) => b[1] - a[1])[0]
  const platforms = new Set(feeds.map(f => f.platform))

  return [
    { label: '24h Mentions', value: `${total}`, sublabel: `${platforms.size} platforms` },
    { label: 'Positive', value: total > 0 ? `${posRatio}%` : '—', sublabel: `${positive} items` },
    { label: 'Negative', value: total > 0 ? `${negRatio}%` : '—', sublabel: `${negative} flagged` },
    { label: 'Top Issue', value: topIssue ? topIssue[0] : '—', sublabel: topIssue ? `${topIssue[1]} mentions` : 'none' },
  ]
}

// ─── Positive Themes ───

function extractPositiveThemes(feeds: FeedItem[]): PositiveTheme[] {
  const posFeeds = feeds.filter(f => f.sentiment === 'positive')
  if (posFeeds.length === 0) return []

  const themeKeywords: Record<string, string[]> = {
    'Lightweight form factor': ['lightweight', 'light', 'comfortable', 'forget', 'invisible', '轻', '舒适', '忘了'],
    'Memory assistant utility': ['memory', 'remember', 'recall', 'playback', 'meeting', '记忆', '回放', '好用'],
    'Privacy-first approach': ['privacy', 'data', 'local', 'transparent', 'trust', 'delete', '隐私', '安全', '放心'],
    'Battery life': ['battery', 'charge', 'all day', 'last', '电池', '续航', '充电'],
    'Build quality': ['premium', 'build', 'quality', 'design', 'beautiful', 'packaging', '精致', '高级', '好看'],
    'Notion integration': ['notion', 'export', 'notes', 'integration', '笔记'],
  }

  const themes: PositiveTheme[] = []
  for (const [theme, keywords] of Object.entries(themeKeywords)) {
    const matching = posFeeds.filter(f => {
      const text = `${f.title} ${f.summary}`.toLowerCase()
      return keywords.some(kw => text.includes(kw))
    })
    if (matching.length > 0) {
      themes.push({
        id: `theme-${theme.toLowerCase().replace(/\s+/g, '-')}`,
        theme,
        mentionCount: matching.length,
        representativeQuote: matching[0].summary.slice(0, 100),
      })
    }
  }
  return themes.sort((a, b) => b.mentionCount - a.mentionCount).slice(0, 6)
}

// ─── Negative Insights ───

function extractNegativeInsights(feeds: FeedItem[]): NegativeInsight[] {
  const negFeeds = feeds.filter(f => f.sentiment === 'negative' && f.issueType)
  if (negFeeds.length === 0) return []

  const groups: Record<string, FeedItem[]> = {}
  for (const f of negFeeds) {
    const key = f.issueType!
    if (!groups[key]) groups[key] = []
    groups[key].push(f)
  }

  return Object.entries(groups).map(([category, items]) => {
    items.sort((a, b) => a.sentimentScore - b.sentimentScore)
    const worst = items[0]
    return {
      id: `insight-${category.toLowerCase().replace(/[\s/]+/g, '-')}`,
      issue: category,
      category,
      summary: worst.whyItMatters || worst.summary.slice(0, 100),
      sourceCount: items.length,
      representativeFeed: { title: worst.title, source: worst.source, sourceUrl: worst.sourceUrl },
      suggestedFixProduct: worst.suggestedFixProduct,
      suggestedFixUx: worst.suggestedFixUx,
      suggestedFixMessage: worst.suggestedFixMessage,
      priority: (items.length >= 4 ? 'P0' : items.length >= 2 ? 'P1' : 'P2') as 'P0' | 'P1' | 'P2',
    }
  }).sort((a, b) => {
    const prio = { P0: 0, P1: 1, P2: 2 }
    return prio[a.priority] - prio[b.priority] || b.sourceCount - a.sourceCount
  })
}

// ─── Geo Points — honest attribution only ───

const COUNTRY_COORDS: Record<string, { lat: number; lng: number }> = {
  'United States': { lat: 39.8, lng: -98.5 },
  'United Kingdom': { lat: 54.0, lng: -2.0 },
  'Germany': { lat: 51.2, lng: 10.4 },
  'France': { lat: 46.2, lng: 2.2 },
  'Japan': { lat: 36.2, lng: 138.3 },
  'South Korea': { lat: 35.9, lng: 127.8 },
  'India': { lat: 20.6, lng: 79.0 },
  'Canada': { lat: 56.1, lng: -106.3 },
  'Australia': { lat: -25.3, lng: 133.8 },
  'Brazil': { lat: -14.2, lng: -51.9 },
  'China': { lat: 35.9, lng: 104.2 },
}

function computeGeoPoints(feeds: FeedItem[]): GeoPoint[] {
  const feedsWithCountry = feeds.filter(f => f.country && COUNTRY_COORDS[f.country])
  const unlocated = feeds.filter(f => !f.country || !COUNTRY_COORDS[f.country])

  const groups: Record<string, { feeds: FeedItem[]; platforms: Set<Platform> }> = {}
  for (const f of feedsWithCountry) {
    const c = f.country!
    if (!groups[c]) groups[c] = { feeds: [], platforms: new Set() }
    groups[c].feeds.push(f)
    groups[c].platforms.add(f.platform)
  }

  const points: GeoPoint[] = Object.entries(groups).map(([country, data]) => {
    const coords = COUNTRY_COORDS[country]
    const pos = data.feeds.filter(f => f.sentiment === 'positive').length
    const neg = data.feeds.filter(f => f.sentiment === 'negative').length
    return {
      id: country.toLowerCase().replace(/[\s-]+/g, '-'),
      label: country,
      lat: coords.lat,
      lng: coords.lng,
      count: data.feeds.length,
      platforms: [...data.platforms],
      sentiment: pos > neg ? 'positive' as Sentiment : neg > pos ? 'negative' as Sentiment : 'neutral' as Sentiment,
    }
  })

  // Unlocated feeds → "Global" bucket instead of fake attribution
  if (unlocated.length > 0) {
    const pos = unlocated.filter(f => f.sentiment === 'positive').length
    const neg = unlocated.filter(f => f.sentiment === 'negative').length
    points.push({
      id: 'global',
      label: 'Global',
      lat: 25,
      lng: -10,
      count: unlocated.length,
      platforms: [...new Set(unlocated.map(f => f.platform))],
      sentiment: pos > neg ? 'positive' : neg > pos ? 'negative' : 'neutral',
    })
  }

  return points.sort((a, b) => b.count - a.count)
}

// ─── Top Issues ───

function computeTopIssues(feeds: FeedItem[]): TopIssue[] {
  const negFeeds = feeds.filter(f => f.sentiment === 'negative' && f.issueType)
  if (negFeeds.length === 0) return []

  const groups: Record<string, { count: number; platforms: Set<Platform> }> = {}
  for (const f of negFeeds) {
    const key = f.issueType!
    if (!groups[key]) groups[key] = { count: 0, platforms: new Set() }
    groups[key].count++
    groups[key].platforms.add(f.platform)
  }

  return Object.entries(groups)
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 5)
    .map(([issue, data], i) => ({
      rank: i + 1,
      issue,
      count: data.count,
      platforms: [...data.platforms],
      severity: data.count >= 4 ? 'P0' as const : data.count >= 2 ? 'P1' as const : 'P2' as const,
    }))
}

// ─── Ticker ───

function computeTicker(feeds: FeedItem[], sourceStatus: SourceStatus[]): string[] {
  const lines: string[] = []
  const livePlatforms = sourceStatus.filter(s => s.status === 'live' && s.itemCount > 0)
  if (livePlatforms.length > 0) {
    lines.push(`Live: ${livePlatforms.map(s => `${s.platform} (${s.itemCount})`).join(' · ')}`)
  }
  const total = feeds.length
  const positive = feeds.filter(f => f.sentiment === 'positive').length
  if (total > 0) lines.push(`${Math.round((positive / total) * 100)}% positive across ${total} items`)

  const negFeeds = feeds.filter(f => f.sentiment === 'negative' && f.issueType)
  if (negFeeds.length > 0) {
    const topIssue = negFeeds.reduce((acc, f) => {
      acc[f.issueType!] = (acc[f.issueType!] || 0) + 1
      return acc
    }, {} as Record<string, number>)
    const sorted = Object.entries(topIssue).sort((a, b) => b[1] - a[1])
    if (sorted[0]) lines.push(`Top issue: ${sorted[0][0]} (${sorted[0][1]})`)
  }
  if (lines.length === 0) lines.push('No data available')
  return lines
}

// ─── Region Summaries ───

async function computeRegionSummaries(regionFeeds: RegionFeeds, topIssues: TopIssue[]): Promise<RegionSummaries> {
  // Use PLATFORM_REGION for authoritative region mapping instead of hardcoded set
  const overseasIssues = topIssues.filter(i => i.platforms.some(p => PLATFORM_REGION[p] === 'overseas'))
  const chinaIssues = topIssues.filter(i => i.platforms.some(p => PLATFORM_REGION[p] === 'china'))

  const [overseas, china] = await Promise.all([
    summarizeRegion('overseas', regionFeeds.overseas, overseasIssues),
    summarizeRegion('china', regionFeeds.china, chinaIssues),
  ])
  return { overseas, china }
}

// ─── Main Loader ───

export async function loadWallData(): Promise<WallData> {
  const mode = getDataMode()
  let feeds: FeedItem[] = []
  let dataMode: 'live' | 'cached' | 'mixed' | 'sample' = 'sample'
  let lastFetchedAt = getGlobalLastFetchedAt()

  if (mode === 'real') {
    const cached = readAllCached()
    if (cached.length > 0) {
      feeds = cached
      dataMode = 'cached' // cached_live data, not freshly fetched this session
      // Supplement with sample data for platforms that have no cached data (e.g. overseas)
      const cachedPlatforms = new Set(cached.map(f => f.platform))
      const samples = readAllSamples()
      const supplemental = samples.filter(s => !cachedPlatforms.has(s.platform))
      if (supplemental.length > 0) {
        feeds = [...feeds, ...supplemental]
        dataMode = 'mixed' // mix of cached real data + sample fallback
      }
    }
  }

  if (feeds.length === 0) {
    feeds = readAllSamples()
    dataMode = 'sample'
    lastFetchedAt = null
  }

  feeds = validateItems(feeds)
  // Only enrich items missing sentiment analysis — never overwrite cached LLM results
  feeds = enrichFeedsSafe(feeds)

  const sourceStatus = buildSourceStatus(feeds)
  const kpis = computeKpis(feeds)
  const geoPoints = computeGeoPoints(feeds)
  const topIssues = computeTopIssues(feeds)
  const positiveThemes = extractPositiveThemes(feeds)
  const negativeInsights = extractNegativeInsights(feeds)
  const ticker = computeTicker(feeds, sourceStatus)

  const regionFeeds: RegionFeeds = {
    overseas: feeds.filter(f => f.region === 'overseas'),
    china: feeds.filter(f => f.region === 'china'),
  }

  const feedsByPlatform = new Map<Platform, FeedItem[]>()
  for (const p of ALL_PLATFORMS) {
    feedsByPlatform.set(p, feeds.filter(f => f.platform === p))
  }
  const platformSummaries = await summarizePlatforms(feedsByPlatform)
  const regionSummaries = await computeRegionSummaries(regionFeeds, topIssues)

  return { feeds, regionFeeds, regionSummaries, platformSummaries, geoPoints, topIssues, kpis, positiveThemes, negativeInsights, ticker, sourceStatus, dataMode, lastFetchedAt }
}
