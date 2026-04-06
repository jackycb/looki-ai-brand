import type { SourceAdapter, RawItem } from '../types'
import { fetchJson, delay, cleanText } from '../scraper-utils'
import { scrapeJdBrowser } from './jd-browser'
import { isBrowserAvailable } from '../browser/session'

/**
 * JD.com Adapter — three fetch modes controlled by JD_MODE:
 *
 *   "api"     — API only, no browser fallback
 *   "browser" — ChromeDriver browser only (recommended — requires logged-in profile)
 *   "auto"    — API first, auto-fallback to browser on block/failure (default)
 *
 * Configure:
 *   JD_PRODUCT_IDS       — Comma-separated product IDs
 *   JD_MAX_REVIEWS       — Max reviews per product (default 300)
 *   JD_MODE              — "auto" | "api" | "browser" (default "auto")
 */

const JD_PAGE_SIZE = 10
const PAGE_DELAY_MIN_MS = 1000
const PAGE_DELAY_MAX_MS = 2000
const PRODUCT_DELAY_MIN_MS = 3000
const PRODUCT_DELAY_MAX_MS = 5000

type JdMode = 'api' | 'browser' | 'auto'

function getProductIds(): string[] {
  const env = process.env.JD_PRODUCT_IDS || ''
  return env.split(',').map(s => s.trim()).filter(Boolean)
}

function getMaxReviews(): number {
  const env = process.env.JD_MAX_REVIEWS
  if (env) { const n = parseInt(env, 10); if (!isNaN(n) && n > 0) return n }
  return 300
}

function getMode(): JdMode {
  const mode = (process.env.JD_MODE || 'auto').toLowerCase()
  if (mode === 'api' || mode === 'browser') return mode
  return 'auto'
}

function randomBetween(min: number, max: number): number {
  return min + Math.random() * (max - min)
}

interface JDComment {
  id: number
  guid: string
  content: string
  creationTime: string
  nickname: string
  score: number
}

interface JDCommentResponse {
  comments?: JDComment[]
}

/** Try API-based review scraping. Returns items + whether it failed. */
async function scrapeReviewsApi(productId: string, maxReviews: number): Promise<{ items: RawItem[]; failed: boolean }> {
  const items: RawItem[] = []
  const seenIds = new Set<string>()
  const totalPages = Math.ceil(maxReviews / JD_PAGE_SIZE)

  for (let page = 0; page < totalPages && items.length < maxReviews; page++) {
    const url = `https://club.jd.com/comment/productPageComments.action?productId=${productId}&score=0&sortType=5&page=${page}&pageSize=${JD_PAGE_SIZE}&isShadowSku=0&fold=1`

    try {
      const data = await fetchJson<JDCommentResponse>(url, {
        headers: {
          'Referer': `https://item.jd.com/${productId}.html`,
          'Origin': 'https://item.jd.com',
          'Host': 'club.jd.com',
          'Accept': '*/*',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
        },
        timeout: 15000,
      })

      if (!data.comments || data.comments.length === 0) {
        if (page === 0) return { items: [], failed: true }
        break
      }

      for (const comment of data.comments) {
        const commentId = `${comment.id || comment.guid}`
        if (seenIds.has(commentId)) continue
        seenIds.add(commentId)

        const content = cleanText(comment.content)
        if (!content) continue

        items.push({
          rawId: `jd-api-${commentId}`,
          platform: 'jd',
          title: content.slice(0, 60) + (content.length > 60 ? '...' : ''),
          body: content,
          author: comment.nickname || '京东用户',
          url: `https://item.jd.com/${productId}.html`,
          publishedAt: comment.creationTime ? new Date(comment.creationTime).toISOString() : new Date().toISOString(),
          language: 'zh',
          rawCategory: 'review',
          extra: { score: comment.score, source: 'api', productId },
        })

        if (items.length >= maxReviews) break
      }

      if (data.comments.length < JD_PAGE_SIZE) break

      if (page < totalPages - 1 && items.length < maxReviews) {
        await delay(randomBetween(PAGE_DELAY_MIN_MS, PAGE_DELAY_MAX_MS))
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      console.warn(`[jd] API failed for product ${productId} page ${page}: ${msg}`)
      if (page === 0) return { items: [], failed: true }
      break
    }
  }

  return { items, failed: false }
}

export const jdAdapter: SourceAdapter = {
  name: 'jd',
  priority: 'B',
  description: 'JD.com product reviews — API + ChromeDriver browser (configure JD_PRODUCT_IDS)',
  requiresAuth: false,

  isAvailable(): boolean {
    return getProductIds().length > 0
  },

  async fetch(keywords: string[]): Promise<RawItem[]> {
    const ids = getProductIds()
    if (ids.length === 0) return []

    const maxReviews = getMaxReviews()
    const mode = getMode()
    const browserReady = await isBrowserAvailable()
    const all: RawItem[] = []

    console.log(`[jd] Mode: ${mode}, products: ${ids.length}, max reviews/product: ${maxReviews}, chromedriver: ${browserReady ? 'yes' : 'no'}`)

    for (let i = 0; i < ids.length; i++) {
      const productId = ids[i]
      console.log(`[jd] Fetching reviews for product ${productId}...`)

      let items: RawItem[] = []

      if (mode === 'browser') {
        if (!browserReady) {
          console.warn(`[jd] ChromeDriver not available for browser mode — skipping ${productId}`)
        } else {
          const result = await scrapeJdBrowser(productId, maxReviews)
          if (result.loginRequired) {
            console.warn(`[jd] ⚠ login_required — ${result.loginReason}`)
          } else if (result.items.length > 0) {
            items = result.items
            console.log(`[jd] Browser: ${items.length} reviews for ${productId}`)
          } else {
            console.warn(`[jd] Browser scrape: 0 reviews for ${productId}`)
          }
        }
      } else if (mode === 'api') {
        const apiResult = await scrapeReviewsApi(productId, maxReviews)
        if (apiResult.items.length > 0) {
          items = apiResult.items
          console.log(`[jd] API: ${items.length} reviews for ${productId}`)
        } else {
          console.warn(`[jd] API failed for ${productId} (no fallback in api-only mode)`)
        }
      } else {
        // Auto mode: API first, browser supplement if insufficient
        const apiResult = await scrapeReviewsApi(productId, maxReviews)
        const threshold = Math.max(10, Math.floor(maxReviews * 0.3))
        const sufficient = !apiResult.failed && apiResult.items.length >= threshold

        if (sufficient) {
          items = apiResult.items
          console.log(`[jd] API sufficient: ${items.length} reviews for ${productId} (threshold: ${threshold})`)
        } else if (browserReady) {
          if (apiResult.items.length > 0) {
            console.log(`[jd] API returned only ${apiResult.items.length}/${threshold} — supplementing with browser...`)
          } else {
            console.log(`[jd] API ${apiResult.failed ? 'blocked' : 'empty'} — falling back to ChromeDriver...`)
          }
          const result = await scrapeJdBrowser(productId, maxReviews)
          if (result.loginRequired) {
            console.warn(`[jd] ⚠ login_required — ${result.loginReason}`)
            items = apiResult.items // keep whatever API got
          } else if (result.items.length > 0) {
            // Merge and deduplicate: browser results take priority for coverage
            const seenIds = new Set(result.items.map(i => i.rawId))
            const apiExtra = apiResult.items.filter(i => !seenIds.has(i.rawId))
            items = [...result.items, ...apiExtra]
            console.log(`[jd] Browser: ${result.items.length}, API unique extra: ${apiExtra.length}, total: ${items.length}`)
          } else {
            items = apiResult.items // keep whatever API got
            console.warn(`[jd] Browser returned 0 — using ${items.length} API results`)
          }
        } else {
          items = apiResult.items
          if (apiResult.failed) {
            console.warn(`[jd] API blocked and ChromeDriver not available for ${productId}`)
          } else {
            console.log(`[jd] API partial: ${items.length} reviews (no browser available to supplement)`)
          }
        }
      }

      all.push(...items)

      if (i < ids.length - 1) {
        await delay(randomBetween(PRODUCT_DELAY_MIN_MS, PRODUCT_DELAY_MAX_MS))
      }
    }

    console.log(`[jd] Total: ${all.length} reviews collected (mode: ${mode})`)
    return all
  },
}
