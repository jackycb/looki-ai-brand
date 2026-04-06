// ─── Ingestion Configuration ───

/** Keywords used to filter content across all platforms */
export const SEARCH_KEYWORDS = [
  'Looki',
  'Looki L1',
  'Looki AI',
  'Looki wearable',
  'Looki memory assistant',
]

/** Shorter keyword set for platforms with limited search */
export const SEARCH_KEYWORDS_SHORT = [
  'Looki L1',
  'Looki wearable',
]

/** Chinese keyword variants for CN platforms */
export const SEARCH_KEYWORDS_CN = [
  'Looki',
  'Looki L1',
  'Looki 可穿戴',
  'Looki 记忆助手',
  'Looki AI 助手',
]

/** Platform-specific configuration */
export const PLATFORM_CONFIG = {
  youtube: {
    maxResults: 15,
    /** Also fetch top N comments per video */
    commentsPerVideo: 15,
    /** Search order: relevance or date */
    order: 'relevance' as const,
  },
  discord: {
    /** Configured server + channel IDs to read */
    channels: [] as { serverId: string; channelId: string; name: string }[],
    maxMessages: 800,
  },
  amazon: {
    /** Product ASINs to monitor */
    productUrls: [
      // Add specific Looki product URLs here
    ] as string[],
    maxReviews: 50,
  },
  jd: {
    /** JD product IDs / URLs */
    productUrls: [] as string[],
    maxReviews: 300,
  },
  tmall: {
    /** Tmall product URLs */
    productUrls: [] as string[],
    maxReviews: 20,
  },
  xiaohongshu: {
    /** Xiaohongshu search keywords */
    maxPosts: 20,
  },
} as const

/** Cache directory relative to project root */
export const CACHE_DIR = 'data/cache'

/** How old cache can be before considered stale (in hours) */
export const CACHE_MAX_AGE_HOURS = 24

/** Data mode: 'mock' or 'real'. Read from env. */
export function getDataMode(): 'mock' | 'real' {
  const mode = process.env.DATA_MODE || process.env.NEXT_PUBLIC_DATA_MODE || 'mock'
  return mode === 'real' ? 'real' : 'mock'
}
