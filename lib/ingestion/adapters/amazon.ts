import * as cheerio from 'cheerio'
import type { SourceAdapter, RawItem } from '../types'
import { PLATFORM_CONFIG } from '../config'
import { fetchPage, delay, cleanText, stripTags } from '../scraper-utils'
import { scrapeAmazonBrowser } from './amazon-browser'
import { isBrowserAvailable } from '../browser/session'

/**
 * Amazon Adapter — three fetch modes controlled by AMAZON_MODE:
 *
 *   "scraper"  — Cheerio HTML scraper only (default, no ChromeDriver)
 *   "browser"  — ChromeDriver browser only
 *   "auto"     — Scraper first, auto-fallback to browser on failure
 *
 * Configure:
 *   AMAZON_ASINS          — Comma-separated product ASINs
 *   AMAZON_MODE           — "auto" | "scraper" | "browser" (default "auto")
 *   AMAZON_MAX_REVIEWS    — Max reviews per ASIN (default 50)
 */

type AmazonMode = 'scraper' | 'browser' | 'auto'

function getAsins(): string[] {
  const env = process.env.AMAZON_ASINS || ''
  const fromEnv = env.split(',').map(s => s.trim()).filter(Boolean)
  const fromConfig = PLATFORM_CONFIG.amazon.productUrls
    .map(u => {
      const match = u.match(/\/dp\/([A-Z0-9]{10})/)
      return match ? match[1] : ''
    })
    .filter(Boolean)
  return [...new Set([...fromEnv, ...fromConfig])]
}

function getMaxReviews(): number {
  const env = process.env.AMAZON_MAX_REVIEWS
  if (env) { const n = parseInt(env, 10); if (!isNaN(n) && n > 0) return n }
  return PLATFORM_CONFIG.amazon.maxReviews
}

function getMode(): AmazonMode {
  const mode = (process.env.AMAZON_MODE || 'auto').toLowerCase()
  if (mode === 'scraper' || mode === 'browser') return mode
  return 'auto'
}

/** Try Cheerio-based HTML scraping. Returns items + whether it failed. */
async function scrapeReviewsScraper(asin: string, maxReviews: number): Promise<{ items: RawItem[]; failed: boolean }> {
  const items: RawItem[] = []
  const url = `https://www.amazon.com/product-reviews/${asin}/?sortBy=recent&filterByStar=all_stars`

  try {
    const html = await fetchPage(url, {
      headers: {
        'Accept-Language': 'en-US,en;q=0.9',
      },
      timeout: 20000,
    })

    const $ = cheerio.load(html)
    const reviews = $('[data-hook="review"]')

    if (reviews.length === 0) return { items: [], failed: true }

    reviews.each((_i, el) => {
      const $el = $(el)
      const reviewId = $el.attr('id') || `amz-${Date.now()}-${_i}`
      const title = cleanText($el.find('[data-hook="review-title"] span:last').text())
      const body = cleanText($el.find('[data-hook="review-body"] span').text())
      const author = cleanText($el.find('.a-profile-name').first().text())
      const dateText = $el.find('[data-hook="review-date"]').text()

      const dateMatch = dateText.match(/on\s+(.+)$/)
      const publishedAt = dateMatch ? new Date(dateMatch[1]).toISOString() : new Date().toISOString()

      if (title || body) {
        items.push({
          rawId: reviewId,
          platform: 'amazon',
          title: title || body.slice(0, 60),
          body: body || title,
          author: author || 'Amazon Customer',
          url: `https://www.amazon.com/dp/${asin}`,
          publishedAt,
          language: 'en',
          rawCategory: 'review',
          extra: { source: 'scraper', asin },
        })
      }
    })
  } catch (err) {
    console.warn(`[amazon] Scraper failed for ASIN ${asin}:`, err instanceof Error ? err.message : err)
    return { items: [], failed: true }
  }

  return { items: items.slice(0, maxReviews), failed: false }
}

export const amazonAdapter: SourceAdapter = {
  name: 'amazon',
  priority: 'B',
  description: 'Amazon product reviews — scraper + ChromeDriver browser (configure AMAZON_ASINS)',
  requiresAuth: false,

  isAvailable(): boolean {
    return getAsins().length > 0
  },

  async fetch(keywords: string[]): Promise<RawItem[]> {
    const asins = getAsins()
    if (asins.length === 0) return []

    const maxReviews = getMaxReviews()
    const mode = getMode()
    const browserReady = await isBrowserAvailable()
    const all: RawItem[] = []

    console.log(`[amazon] Mode: ${mode}, ASINs: ${asins.length}, max reviews/ASIN: ${maxReviews}, chromedriver: ${browserReady ? 'yes' : 'no'}`)

    for (let i = 0; i < asins.length; i++) {
      const asin = asins[i]
      console.log(`[amazon] Fetching reviews for ASIN ${asin}...`)

      let items: RawItem[] = []

      if (mode === 'browser') {
        if (!browserReady) {
          console.warn(`[amazon] ChromeDriver not available for browser mode — skipping ${asin}`)
        } else {
          const browserResult = await scrapeAmazonBrowser(asin, maxReviews)
          if (browserResult.loginRequired) {
            console.warn(`[amazon] ⚠ login_required — ${browserResult.loginReason}`)
          } else if (browserResult.items.length > 0) {
            items = browserResult.items
            console.log(`[amazon] Browser: ${items.length} reviews for ${asin}`)
          } else {
            console.warn(`[amazon] Browser scrape: 0 reviews for ${asin}`)
          }
        }
      } else if (mode === 'scraper') {
        const result = await scrapeReviewsScraper(asin, maxReviews)
        if (result.items.length > 0) {
          items = result.items
          console.log(`[amazon] Scraper: ${items.length} reviews for ${asin}`)
        } else {
          console.warn(`[amazon] Scraper failed for ${asin}`)
        }
      } else {
        // Auto: scraper first, browser supplement if insufficient
        const result = await scrapeReviewsScraper(asin, maxReviews)
        const threshold = Math.max(5, Math.floor(maxReviews * 0.3))
        const sufficient = !result.failed && result.items.length >= threshold

        if (sufficient) {
          items = result.items
          console.log(`[amazon] Scraper sufficient: ${items.length} reviews for ${asin} (threshold: ${threshold})`)
        } else if (browserReady) {
          if (result.items.length > 0) {
            console.log(`[amazon] Scraper returned only ${result.items.length}/${threshold} — supplementing with browser...`)
          } else {
            console.log(`[amazon] Scraper ${result.failed ? 'blocked' : 'empty'} — falling back to ChromeDriver...`)
          }
          const browserResult = await scrapeAmazonBrowser(asin, maxReviews)
          if (browserResult.loginRequired) {
            console.warn(`[amazon] ⚠ login_required — ${browserResult.loginReason}`)
            items = result.items
          } else if (browserResult.items.length > 0) {
            const seenIds = new Set(browserResult.items.map(i => i.rawId))
            const scraperExtra = result.items.filter(i => !seenIds.has(i.rawId))
            items = [...browserResult.items, ...scraperExtra]
            console.log(`[amazon] Browser: ${browserResult.items.length}, scraper unique extra: ${scraperExtra.length}, total: ${items.length}`)
          } else {
            items = result.items
            console.warn(`[amazon] Browser returned 0 — using ${items.length} scraper results`)
          }
        } else {
          items = result.items
          if (result.failed) {
            console.warn(`[amazon] Scraper failed and ChromeDriver not available for ${asin}`)
          } else {
            console.log(`[amazon] Scraper partial: ${items.length} reviews (no browser available to supplement)`)
          }
        }
      }

      all.push(...items)

      if (i < asins.length - 1) {
        await delay(3000 + Math.random() * 2000)
      }
    }

    console.log(`[amazon] Total: ${all.length} reviews collected (mode: ${mode})`)
    return all
  },
}
