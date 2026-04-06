// ─── Core Types ───

/** Supported platforms — extensible for future integrations */
export type Platform =
  | 'youtube' | 'discord' | 'amazon' | 'jd' | 'xiaohongshu' | 'tmall'   // current
  | 'x' | 'reddit' | 'tiktok' | 'instagram' | 'facebook'                 // overseas planned
  | 'taobao' | 'douyin' | 'bilibili'                                      // china planned

export type Region = 'overseas' | 'china'

/** Map platform to region */
export const PLATFORM_REGION: Record<Platform, Region> = {
  youtube: 'overseas',
  discord: 'overseas',
  amazon: 'overseas',
  x: 'overseas',
  reddit: 'overseas',
  tiktok: 'overseas',
  instagram: 'overseas',
  facebook: 'overseas',
  jd: 'china',
  xiaohongshu: 'china',
  tmall: 'china',
  taobao: 'china',
  douyin: 'china',
  bilibili: 'china',
}

export type FeedType = 'news' | 'review' | 'voice'

export type Sentiment = 'positive' | 'neutral' | 'negative'

/** Origin tracks how this data was obtained — the single source of truth for honesty */
export type Origin = 'live' | 'cached_live' | 'sample'

// ─── Normalized Feed Item ───

export type FeedItem = {
  id: string
  platform: Platform
  type: FeedType
  title: string
  summary: string
  source: string
  sourceUrl: string
  verifiedUrl: boolean
  author?: string
  publishedAt: string
  fetchedAt: string
  platformItemId: string
  origin: Origin
  region: Region
  language?: string
  country?: string
  featured?: boolean
  rawCategory?: string

  // Sentiment
  sentiment: Sentiment
  sentimentScore: number // -1.0 to 1.0

  // AI analysis fields (populated by enrichment)
  issueType?: string
  whyItMatters?: string
  suggestedFixProduct?: string
  suggestedFixUx?: string
  suggestedFixMessage?: string
}

// ─── Raw Item (what adapters produce before normalization) ───

export type RawItem = {
  rawId: string
  platform: Platform
  title: string
  body: string
  author?: string
  url: string
  publishedAt: string
  language?: string
  rawCategory?: string
  extra?: Record<string, unknown>
}

// ─── Adapter Interface ───

export type AdapterPriority = 'A' | 'B'

export interface SourceAdapter {
  name: Platform
  priority: AdapterPriority
  description: string
  requiresAuth: boolean
  isAvailable(): boolean
  fetch(keywords: string[]): Promise<RawItem[]>
}

// ─── Source Status ───

export type SourceStatusType = 'live' | 'cached' | 'sample' | 'unavailable'

export type SourceStatus = {
  platform: Platform
  status: SourceStatusType
  itemCount: number
  lastFetched?: string
  error?: string
}

// ─── Negative Insight (aggregated from real data) ───

export type NegativeInsight = {
  id: string
  issue: string
  category: string
  summary: string
  sourceCount: number
  representativeFeed: { title: string; source: string; sourceUrl: string }
  suggestedFixProduct?: string
  suggestedFixUx?: string
  suggestedFixMessage?: string
  priority: 'P0' | 'P1' | 'P2'
}

// ─── Positive Theme (aggregated from real data) ───

export type PositiveTheme = {
  id: string
  theme: string
  mentionCount: number
  representativeQuote: string
}

// ─── KPI (always computed from real data) ───

export type WallKpi = {
  label: string
  value: string
  sublabel: string
}

// ─── Geo data for map visualization ───

export type GeoPoint = {
  id: string
  label: string
  lat: number
  lng: number
  count: number
  platforms: Platform[]
  sentiment: Sentiment
}

// ─── Top Issue (cross-platform, ranked) ───

export type TopIssue = {
  rank: number
  issue: string
  count: number
  platforms: Platform[]
  severity: 'P0' | 'P1' | 'P2'
}

// ─── Platform Summary (LLM-generated per-platform digest) ───

export type PlatformSummary = {
  platform: Platform
  region: Region
  totalItems: number
  positive: number
  negative: number
  neutral: number
  /** LLM-generated 2-4 bullet summary of all reviews */
  summary: string[]
  /** Top issue (if any negative feedback) */
  topIssue?: string
  /** Overall sentiment label */
  overallSentiment: Sentiment
}

// ─── Region Summary (LLM-generated intelligence digest per region) ───

export type RegionSummaryIssue = {
  issue: string
  count: number
  severity: 'P0' | 'P1' | 'P2'
  suggestion?: string
}

export type QuoteSnippet = {
  text: string
  platform: Platform
  source?: string
  sourceUrl?: string
  publishedAt?: string
}

export type RegionSummary = {
  region: Region
  /** 3-5 core insight bullets */
  bullets: string[]
  /** Key issues with counts */
  topIssues: RegionSummaryIssue[]
  /** 2-3 representative original quotes with platform metadata */
  quoteSnippets: QuoteSnippet[]
  overallSentiment: Sentiment
  totalItems: number
  positiveRatio: number
}

// ─── Full wall data response ───

export type RegionFeeds = {
  overseas: FeedItem[]
  china: FeedItem[]
}

export type RegionSummaries = {
  overseas: RegionSummary
  china: RegionSummary
}

export type WallData = {
  feeds: FeedItem[]
  regionFeeds: RegionFeeds
  regionSummaries: RegionSummaries
  platformSummaries: PlatformSummary[]
  geoPoints: GeoPoint[]
  topIssues: TopIssue[]
  kpis: WallKpi[]
  positiveThemes: PositiveTheme[]
  negativeInsights: NegativeInsight[]
  ticker: string[]
  sourceStatus: SourceStatus[]
  dataMode: 'live' | 'cached' | 'mixed' | 'sample'
  lastFetchedAt: string | null
}
