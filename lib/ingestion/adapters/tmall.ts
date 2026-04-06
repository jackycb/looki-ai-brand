import type { SourceAdapter, RawItem } from '../types'
import { fetchPage, delay, cleanText } from '../scraper-utils'
import { scrapeTmallBrowser } from './tmall-browser'
import { isBrowserAvailable } from '../browser/session'

/**
 * Tmall Adapter — three fetch modes controlled by TMALL_MODE:
 *
 *   "api"     — JSONP review API only
 *   "browser" — ChromeDriver browser only (recommended — requires logged-in profile)
 *   "auto"    — API first, auto-fallback to browser on failure (default)
 *
 * Configure:
 *   TMALL_PRODUCT_IDS    — Comma-separated product IDs
 *   TMALL_SKU_IDS        — Comma-separated SKU IDs (optional, for specific variants)
 *   TMALL_MODE           — "auto" | "api" | "browser" (default "auto")
 *   TMALL_MAX_REVIEWS    — Max reviews per product (default 300)
 */

type TmallMode = 'api' | 'browser' | 'auto'

function getProductIds(): string[] {
  const env = process.env.TMALL_PRODUCT_IDS || ''
  return env.split(',').map(s => s.trim()).filter(Boolean)
}

function getMaxReviews(): number {
  const env = process.env.TMALL_MAX_REVIEWS
  if (env) { const n = parseInt(env, 10); if (!isNaN(n) && n > 0) return n }
  return 300
}

function getMode(): TmallMode {
  const mode = (process.env.TMALL_MODE || 'auto').toLowerCase()
  if (mode === 'api' || mode === 'browser') return mode
  return 'auto'
}

interface TmallRate {
  id?: string
  rateContent?: string
  rateDate?: string
  displayUserNick?: string
}

/** Try JSONP API-based review scraping */
async function scrapeReviewsApi(productId: string, maxReviews: number): Promise<{ items: RawItem[]; failed: boolean }> {
  const items: RawItem[] = []
  const pageSize = Math.min(maxReviews, 20)

  const url = `https://rate.tmall.com/list_detail_rate.htm?itemId=${productId}&sellerId=0&order=3&currentPage=1&pageSize=${pageSize}&callback=_`

  try {
    const raw = await fetchPage(url, {
      headers: {
        'Referer': `https://detail.tmall.com/item.htm?id=${productId}`,
        'Accept-Language': 'zh-CN,zh;q=0.9',
      },
      timeout: 15000,
    })

    const jsonMatch = raw.match(/\w+\(({[\s\S]*})\)/)
    if (!jsonMatch) {
      console.warn(`[tmall] No JSONP data for product ${productId}`)
      return { items: [], failed: true }
    }

    const data = JSON.parse(jsonMatch[1])
    const rates: TmallRate[] = data?.rateDetail?.rateList || data?.rateList || []

    if (rates.length === 0) return { items: [], failed: true }

    for (const rate of rates) {
      const content = cleanText(rate.rateContent || '')
      if (!content || content.length < 5) continue

      items.push({
        rawId: rate.id || `tmall-api-${productId}-${items.length}`,
        platform: 'tmall',
        title: content.slice(0, 60) + (content.length > 60 ? '...' : ''),
        body: content,
        author: rate.displayUserNick || '天猫用户',
        url: `https://detail.tmall.com/item.htm?id=${productId}`,
        publishedAt: rate.rateDate ? new Date(rate.rateDate).toISOString() : new Date().toISOString(),
        language: 'zh',
        rawCategory: 'review',
        extra: { source: 'api', productId },
      })
    }
  } catch (err) {
    console.warn(`[tmall] API failed for product ${productId}:`, err instanceof Error ? err.message : err)
    return { items: [], failed: true }
  }

  return { items, failed: false }
}

export const tmallAdapter: SourceAdapter = {
  name: 'tmall',
  priority: 'B',
  description: 'Tmall product reviews — API + ChromeDriver browser (configure TMALL_PRODUCT_IDS)',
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

    console.log(`[tmall] Mode: ${mode}, products: ${ids.length}, max reviews/product: ${maxReviews}, chromedriver: ${browserReady ? 'yes' : 'no'}`)

    for (let i = 0; i < ids.length; i++) {
      const productId = ids[i]
      console.log(`[tmall] Fetching reviews for product ${productId}...`)

      let items: RawItem[] = []

      if (mode === 'browser') {
        if (!browserReady) {
          console.warn(`[tmall] ChromeDriver not available for browser mode — skipping ${productId}`)
        } else {
          const result = await scrapeTmallBrowser(productId, maxReviews)
          if (result.loginRequired) {
            console.warn(`[tmall] ⚠ login_required — ${result.loginReason}`)
          } else if (result.items.length > 0) {
            items = result.items
            console.log(`[tmall] Browser: ${items.length} reviews for ${productId}`)
          } else {
            console.warn(`[tmall] Browser scrape: 0 reviews for ${productId}`)
          }
        }
      } else if (mode === 'api') {
        const apiResult = await scrapeReviewsApi(productId, maxReviews)
        if (apiResult.items.length > 0) {
          items = apiResult.items
          console.log(`[tmall] API: ${items.length} reviews for ${productId}`)
        } else {
          console.warn(`[tmall] API failed for ${productId}`)
        }
      } else {
        // Auto: API first, browser supplement if insufficient
        const apiResult = await scrapeReviewsApi(productId, maxReviews)
        const threshold = Math.max(10, Math.floor(maxReviews * 0.3))
        const sufficient = !apiResult.failed && apiResult.items.length >= threshold

        if (sufficient) {
          items = apiResult.items
          console.log(`[tmall] API sufficient: ${items.length} reviews for ${productId} (threshold: ${threshold})`)
        } else if (browserReady) {
          if (apiResult.items.length > 0) {
            console.log(`[tmall] API returned only ${apiResult.items.length}/${threshold} — supplementing with browser...`)
          } else {
            console.log(`[tmall] API ${apiResult.failed ? 'blocked' : 'empty'} — falling back to ChromeDriver...`)
          }
          const result = await scrapeTmallBrowser(productId, maxReviews)
          if (result.loginRequired) {
            console.warn(`[tmall] ⚠ login_required — ${result.loginReason}`)
            items = apiResult.items
          } else if (result.items.length > 0) {
            const seenIds = new Set(result.items.map(i => i.rawId))
            const apiExtra = apiResult.items.filter(i => !seenIds.has(i.rawId))
            items = [...result.items, ...apiExtra]
            console.log(`[tmall] Browser: ${result.items.length}, API unique extra: ${apiExtra.length}, total: ${items.length}`)
          } else {
            items = apiResult.items
            console.warn(`[tmall] Browser returned 0 — using ${items.length} API results`)
          }
        } else {
          items = apiResult.items
          if (apiResult.failed) {
            console.warn(`[tmall] API failed and ChromeDriver not available for ${productId}`)
          } else {
            console.log(`[tmall] API partial: ${items.length} reviews (no browser available to supplement)`)
          }
        }
      }

      all.push(...items)

      if (i < ids.length - 1) {
        await delay(3000 + Math.random() * 3000)
      }
    }

    console.log(`[tmall] Total: ${all.length} reviews collected (mode: ${mode})`)
    return all
  },
}
