import * as cheerio from 'cheerio'
import type { SourceAdapter, RawItem } from '../types'
import { PLATFORM_CONFIG } from '../config'
import { fetchPage, delay, cleanText } from '../scraper-utils'
import { scrapeXhsBrowser } from './xiaohongshu-browser'
import { isBrowserAvailable } from '../browser/session'

/**
 * Xiaohongshu (小红书) Adapter — three fetch modes controlled by XHS_MODE:
 *
 *   "scraper"  — Cheerio HTML scraper only (rarely works — XHS has strong anti-bot)
 *   "browser"  — ChromeDriver browser only (recommended — requires logged-in profile)
 *   "auto"     — Scraper first, auto-fallback to browser on failure (default)
 *
 * Configure:
 *   XHS_ENABLED           — "true" | "false" (default "true")
 *   XHS_MODE              — "auto" | "scraper" | "browser" (default "auto")
 *   XHS_MAX_POSTS         — Max posts per keyword (default 20)
 */

type XhsMode = 'scraper' | 'browser' | 'auto'

function getMaxPosts(): number {
  const env = process.env.XHS_MAX_POSTS
  if (env) { const n = parseInt(env, 10); if (!isNaN(n) && n > 0) return n }
  return PLATFORM_CONFIG.xiaohongshu.maxPosts
}

function getMode(): XhsMode {
  const raw = process.env.XHS_MODE || process.env.XHS_BROWSER_MODE
  if (raw) {
    const mode = raw.toLowerCase()
    if (mode === 'scraper') return 'scraper'
    if (mode === 'browser' || mode === 'true') return 'browser'
  }
  return 'auto'
}

/** Try Cheerio-based HTML scraping. Returns items + whether it failed. */
async function scrapeSearchScraper(keyword: string, maxPosts: number): Promise<{ items: RawItem[]; failed: boolean }> {
  const items: RawItem[] = []
  const url = `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(keyword)}&source=web_search_result_notes`

  try {
    const html = await fetchPage(url, {
      headers: {
        'Referer': 'https://www.xiaohongshu.com/',
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
      },
      timeout: 20000,
    })

    const $ = cheerio.load(html)
    const selectors = ['.note-item', '[data-type="note"]', '.search-result-item', 'section.note-item']
    let found = false

    for (const sel of selectors) {
      const notes = $(sel)
      if (notes.length === 0) continue
      found = true

      notes.each((_i, el) => {
        if (items.length >= maxPosts) return false
        const $el = $(el)
        const title = cleanText($el.find('.title, h3, .note-title').first().text())
        const desc = cleanText($el.find('.desc, .note-desc, p').first().text())
        const author = cleanText($el.find('.author, .nickname, .user-name').first().text())
        const link = $el.find('a').first().attr('href') || ''
        const noteId = link.match(/\/explore\/(\w+)/) || link.match(/\/discovery\/item\/(\w+)/)

        if (title || desc) {
          items.push({
            rawId: noteId ? noteId[1] : `xhs-${Date.now()}-${_i}`,
            platform: 'xiaohongshu',
            title: title || desc.slice(0, 60),
            body: desc || title,
            author: author || '小红书用户',
            url: noteId ? `https://www.xiaohongshu.com/explore/${noteId[1]}` : 'https://www.xiaohongshu.com',
            publishedAt: new Date().toISOString(),
            language: 'zh',
            rawCategory: 'post',
            extra: { source: 'scraper', keyword },
          })
        }
      })
      break
    }

    if (!found) {
      // Fallback: try to extract from embedded JSON state (SSR data)
      const scriptMatch = html.match(/__INITIAL_STATE__\s*=\s*({[\s\S]*?})\s*<\/script>/)
        || html.match(/window\.__INITIAL_SSR_STATE__\s*=\s*({[\s\S]*?})\s*;?\s*<\/script>/)
      if (scriptMatch) {
        try {
          const jsonStr = scriptMatch[1].replace(/undefined/g, 'null').replace(/\bNaN\b/g, 'null')
          const state = JSON.parse(jsonStr)
          const notes = state?.search?.notes || state?.noteList || state?.data?.notes || []
          for (const note of (Array.isArray(notes) ? notes : [])) {
            if (items.length >= maxPosts) break
            const id = note.id || note.noteId || `xhs-${Date.now()}-${items.length}`
            items.push({
              rawId: String(id),
              platform: 'xiaohongshu',
              title: cleanText(note.title || note.displayTitle || ''),
              body: cleanText(note.desc || note.description || note.title || ''),
              author: note.user?.nickname || note.nickname || '小红书用户',
              url: `https://www.xiaohongshu.com/explore/${id}`,
              publishedAt: note.time ? new Date(note.time).toISOString() : new Date().toISOString(),
              language: 'zh',
              rawCategory: 'post',
              extra: { source: 'scraper-ssr', keyword },
            })
          }
        } catch {
          // JSON parse failed
        }
      }
    }

    if (items.length === 0) return { items: [], failed: true }
  } catch (err) {
    console.warn(`[xiaohongshu] Scraper failed for keyword "${keyword}":`, err instanceof Error ? err.message : err)
    return { items: [], failed: true }
  }

  return { items, failed: false }
}

export const xiaohongshuAdapter: SourceAdapter = {
  name: 'xiaohongshu',
  priority: 'B',
  description: 'Xiaohongshu posts — scraper + ChromeDriver browser (configure XHS_MODE)',
  requiresAuth: false,

  isAvailable(): boolean {
    return process.env.XHS_ENABLED !== 'false'
  },

  async fetch(keywords: string[]): Promise<RawItem[]> {
    const maxPosts = getMaxPosts()
    const mode = getMode()
    const browserReady = await isBrowserAvailable()
    const all: RawItem[] = []
    const seen = new Set<string>()

    const cnKeywords = keywords.filter(k => /[\u4e00-\u9fff]/.test(k))
    const searchTerms = cnKeywords.length > 0 ? cnKeywords : ['Looki L1', 'Looki']

    console.log(`[xiaohongshu] Mode: ${mode}, keywords: ${searchTerms.length}, max posts: ${maxPosts}, chromedriver: ${browserReady ? 'yes' : 'no'}`)

    for (const kw of searchTerms.slice(0, 3)) {
      const perKeyword = Math.ceil(maxPosts / searchTerms.length)
      let items: RawItem[] = []

      if (mode === 'browser') {
        if (!browserReady) {
          console.warn(`[xiaohongshu] ChromeDriver not available for browser mode — skipping "${kw}"`)
        } else {
          const result = await scrapeXhsBrowser(kw, perKeyword)
          if (result.loginRequired) {
            console.warn(`[xiaohongshu] ⚠ login_required — ${result.loginReason}`)
          } else if (result.items.length > 0) {
            items = result.items
            console.log(`[xiaohongshu] Browser: ${items.length} posts for "${kw}"`)
          } else {
            console.warn(`[xiaohongshu] Browser scrape: 0 posts for "${kw}"`)
          }
        }
      } else if (mode === 'scraper') {
        const result = await scrapeSearchScraper(kw, perKeyword)
        if (result.items.length > 0) {
          items = result.items
          console.log(`[xiaohongshu] Scraper: ${items.length} posts for "${kw}"`)
        } else {
          console.warn(`[xiaohongshu] Scraper failed for "${kw}"`)
        }
      } else {
        // Auto: scraper first, browser fallback
        const result = await scrapeSearchScraper(kw, perKeyword)
        if (result.items.length > 0) {
          items = result.items
          console.log(`[xiaohongshu] Scraper success: ${items.length} posts for "${kw}"`)
        } else if (result.failed && browserReady) {
          console.log(`[xiaohongshu] Scraper blocked — auto-fallback to ChromeDriver...`)
          const browserResult = await scrapeXhsBrowser(kw, perKeyword)
          if (browserResult.loginRequired) {
            console.warn(`[xiaohongshu] ⚠ login_required — ${browserResult.loginReason}`)
          } else if (browserResult.items.length > 0) {
            items = browserResult.items
            console.log(`[xiaohongshu] Browser fallback success: ${items.length} posts for "${kw}"`)
          } else {
            console.warn(`[xiaohongshu] Both scraper and browser: 0 posts for "${kw}"`)
          }
        } else if (result.failed) {
          console.warn(`[xiaohongshu] Scraper failed and ChromeDriver not available for "${kw}"`)
        }
      }

      for (const post of items) {
        if (!seen.has(post.rawId)) {
          seen.add(post.rawId)
          all.push(post)
        }
      }

      await delay(5000 + Math.random() * 5000)
    }

    console.log(`[xiaohongshu] Total: ${all.length} posts collected (mode: ${mode})`)
    return all.slice(0, maxPosts)
  },
}
