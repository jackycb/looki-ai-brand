import type { RawItem, FeedItem, FeedType, Platform, Origin } from './types'
import { PLATFORM_REGION } from './types'

function inferType(platform: Platform, rawCategory?: string): FeedType {
  if (rawCategory === 'comment' || rawCategory === 'voice' || rawCategory === 'post') return 'voice'
  if (rawCategory === 'review') return 'review'
  if (rawCategory === 'news') return 'news'
  const reviewPlatforms: Platform[] = ['amazon', 'jd', 'tmall', 'taobao']
  const voicePlatforms: Platform[] = ['discord', 'xiaohongshu', 'x', 'reddit', 'tiktok', 'instagram', 'facebook', 'douyin', 'bilibili']
  if (reviewPlatforms.includes(platform)) return 'review'
  if (voicePlatforms.includes(platform)) return 'voice'
  return 'review'
}

function inferSource(platform: Platform, author?: string): string {
  const labels: Record<string, string> = {
    youtube: 'YouTube', discord: 'Discord', amazon: 'Amazon',
    jd: 'JD.com', xiaohongshu: 'Xiaohongshu', tmall: 'Tmall',
    x: 'X (Twitter)', reddit: 'Reddit', tiktok: 'TikTok',
    instagram: 'Instagram', facebook: 'Facebook',
    taobao: 'Taobao', douyin: 'Douyin', bilibili: 'Bilibili',
  }
  const base = labels[platform] || platform
  return author ? `${base} · ${author}` : base
}

function detectLanguage(text: string): string {
  const cnChars = text.match(/[\u4e00-\u9fff]/g)
  if (cnChars && cnChars.length > text.length * 0.1) return 'zh'
  return 'en'
}

/**
 * Infer country only when evidence is reliable.
 * Returns undefined for ambiguous cases — no fake geographic precision.
 */
function inferCountry(raw: RawItem): string | undefined {
  // Amazon: explicit "Reviewed in [Country]" marker
  if (raw.platform === 'amazon') {
    const match = raw.body?.match(/Reviewed in (?:the )?(\w[\w\s]+)/i)
    if (match) return match[1].trim()
    return undefined // Don't default to US
  }
  // Chinese platforms — certain
  if (raw.platform === 'jd' || raw.platform === 'tmall' || raw.platform === 'xiaohongshu') {
    return 'China'
  }
  // YouTube / Discord: only assign when language gives strong signal
  const lang = raw.language || detectLanguage(`${raw.title} ${raw.body}`)
  if (lang === 'zh') return 'China'
  if (/[\u3040-\u309f\u30a0-\u30ff]/.test(raw.body)) return 'Japan'
  if (/[\uac00-\ud7af]/.test(raw.body)) return 'South Korea'
  // English content could be from anywhere — don't assume
  return undefined
}

function truncate(text: string, max: number): string {
  if (!text || text.length <= max) return text
  const cut = text.slice(0, max)
  const lastSpace = cut.lastIndexOf(' ')
  return (lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut) + '…'
}

function clean(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** Normalize a raw item into a FeedItem. Origin is always 'live' for freshly fetched data. */
export function normalizeItem(raw: RawItem, origin: Origin = 'live'): FeedItem {
  const title = clean(raw.title || '')
  const body = clean(raw.body || '')
  const now = new Date().toISOString()

  return {
    id: `${raw.platform}-${raw.rawId}`,
    platform: raw.platform,
    type: inferType(raw.platform, raw.rawCategory),
    title: truncate(title, 120) || truncate(body, 80),
    summary: truncate(body, 200),
    source: inferSource(raw.platform, raw.author),
    sourceUrl: raw.url,
    verifiedUrl: raw.url.startsWith('http'),
    author: raw.author,
    publishedAt: raw.publishedAt || now,
    fetchedAt: now,
    platformItemId: raw.rawId,
    origin,
    region: PLATFORM_REGION[raw.platform],
    language: raw.language || detectLanguage(title + ' ' + body),
    country: inferCountry(raw),
    rawCategory: raw.rawCategory,
    sentiment: 'neutral', // will be overwritten by enrichment
    sentimentScore: 0,
  }
}

/** Normalize + deduplicate an array of raw items */
export function normalizeAll(items: RawItem[], origin: Origin = 'live'): FeedItem[] {
  const seen = new Set<string>()
  const result: FeedItem[] = []
  for (const raw of items) {
    const normalized = normalizeItem(raw, origin)
    if (!seen.has(normalized.id)) {
      seen.add(normalized.id)
      result.push(normalized)
    }
  }
  result.sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
  return result
}
