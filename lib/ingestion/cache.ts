import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs'
import { join } from 'path'
import type { FeedItem, Platform } from './types'
import { PLATFORM_REGION } from './types'
import { CACHE_DIR } from './config'

/** All platforms — single source shared with loader.ts */
const ALL_CACHE_PLATFORMS: Platform[] = [
  'youtube', 'discord', 'x', 'amazon', 'jd', 'xiaohongshu', 'tmall',
  'reddit', 'tiktok', 'instagram', 'facebook', 'taobao', 'douyin', 'bilibili',
]

function getCacheDir(): string {
  const dir = join(process.cwd(), CACHE_DIR)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  return dir
}

function getSamplesDir(): string {
  return join(process.cwd(), 'data/samples')
}

function getCachePath(platform: Platform): string {
  return join(getCacheDir(), `${platform}.json`)
}

function getSamplePath(platform: Platform): string {
  return join(getSamplesDir(), `${platform}.json`)
}

function getMetaPath(): string {
  return join(getCacheDir(), '_meta.json')
}

// ─── Cache Metadata ───

type CacheMeta = Record<string, { fetchedAt: string; count: number }>

function readMeta(): CacheMeta {
  const path = getMetaPath()
  if (!existsSync(path)) return {}
  try { return JSON.parse(readFileSync(path, 'utf-8')) } catch { return {} }
}

function writeMeta(meta: CacheMeta): void {
  writeFileSync(getMetaPath(), JSON.stringify(meta, null, 2))
}

// ─── Cache Read/Write (real fetched data only) ───

export function readCache(platform: Platform): FeedItem[] | null {
  const path = getCachePath(platform)
  if (!existsSync(path)) return null
  try {
    const data = JSON.parse(readFileSync(path, 'utf-8'))
    return Array.isArray(data) ? data : null
  } catch { return null }
}

export function writeCache(platform: Platform, items: FeedItem[]): void {
  // Never overwrite existing cache with fewer results (e.g. when scraper partially fails)
  const existing = readCache(platform)
  if (existing && existing.length > 0 && items.length < existing.length * 0.5) {
    console.warn(`[cache] Skipping write for ${platform}: ${items.length} new < ${existing.length} existing (>50% drop). Use FORCE_CACHE_WRITE=true to override.`)
    if (process.env.FORCE_CACHE_WRITE !== 'true') return
  }
  writeFileSync(getCachePath(platform), JSON.stringify(items, null, 2))
  const meta = readMeta()
  meta[platform] = { fetchedAt: new Date().toISOString(), count: items.length }
  writeMeta(meta)
}

/** Get last fetch timestamp for a platform */
export function getLastFetchedAt(platform: Platform): string | null {
  const meta = readMeta()
  return meta[platform]?.fetchedAt ?? null
}

/** Get latest fetchedAt across all platforms */
export function getGlobalLastFetchedAt(): string | null {
  const meta = readMeta()
  const timestamps = Object.values(meta).map(m => m.fetchedAt).filter(Boolean)
  if (timestamps.length === 0) return null
  return timestamps.sort().pop()!
}

// ─── Sample Data (hand-written, clearly separated) ───

export function readSamples(platform: Platform): FeedItem[] | null {
  const path = getSamplePath(platform)
  if (!existsSync(path)) return null
  try {
    const data: FeedItem[] = JSON.parse(readFileSync(path, 'utf-8'))
    if (!Array.isArray(data)) return null
    // Force origin to 'sample' — never trust sample files claiming to be live
    const cnPlatforms: Platform[] = ['jd', 'xiaohongshu', 'tmall', 'taobao', 'douyin', 'bilibili']
    return data.map(item => ({
      ...item,
      origin: 'sample' as const,
      region: PLATFORM_REGION[platform],
      // Only assign country when confident: CN platforms → China; others → undefined (no fake geo)
      country: cnPlatforms.includes(platform) ? 'China' : (item.country || undefined),
      verifiedUrl: false,
    }))
  } catch { return null }
}

// ─── Aggregated Reads ───

/** Read all cached (real) data */
export function readAllCached(): FeedItem[] {
  const all: FeedItem[] = []
  for (const p of ALL_CACHE_PLATFORMS) {
    const items = readCache(p)
    if (items) {
      // Mark as cached_live since they were fetched previously
      all.push(...items.map(i => ({ ...i, origin: 'cached_live' as const, region: PLATFORM_REGION[p] })))
    }
  }
  return all.sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
}

/** Read all sample data */
export function readAllSamples(): FeedItem[] {
  const all: FeedItem[] = []
  for (const p of ALL_CACHE_PLATFORMS) {
    const items = readSamples(p)
    if (items) all.push(...items)
  }
  return all.sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
}

/** Check if a URL looks like a real URL (not example/placeholder) */
function isRealUrl(url: string): boolean {
  if (!url || !url.startsWith('http')) return false
  if (url.includes('example') || url.includes('placeholder') || url === '#') return false
  return true
}

/** Validate and mark items — any sample URLs get verifiedUrl=false */
export function validateItems(items: FeedItem[]): FeedItem[] {
  return items.map(item => ({
    ...item,
    verifiedUrl: isRealUrl(item.sourceUrl),
    // If URL is fake, force origin to sample
    origin: isRealUrl(item.sourceUrl) ? item.origin : 'sample',
  }))
}
