/**
 * Tmall Browser Scraper — ChromeDriver + Rate API.
 *
 * Strategy (discovered from real Tmall page):
 *   1. Open product page in logged-in browser (for cookies/session)
 *   2. Extract sellerId from page (userId in __INITIAL_DATA__ or cookies)
 *   3. Call rate.tmall.com JSONP API from browser context (with cookies)
 *   4. Parse rateList from API response
 *   5. Paginate through pages
 *
 * The rate API returns structured data (rateContent, displayUserNick, rateDate, etc.)
 * which is much more reliable than DOM scraping on Tmall's new ice.js SSR pages
 * that don't render review sections in automated browsers.
 */

import { createHash } from 'crypto'
import type { RawItem } from '../types'
import type { ScrapeResult } from '../browser/types'
import {
  withBrowserSession,
  navigateTo,
  getCurrentUrl,
  sleep,
  executeScript,
  waitForPageStable,
} from '../browser/session'

function stableId(productId: string, content: string, author: string): string {
  const hash = createHash('md5').update(`tmall:${productId}:${author}:${content}`).digest('hex').slice(0, 12)
  return `tmall-${productId}-${hash}`
}

function getSkuIds(): string[] {
  const env = process.env.TMALL_SKU_IDS || ''
  return env.split(',').map(s => s.trim()).filter(Boolean)
}

interface TmallRateItem {
  id: number
  rateContent: string
  displayUserNick: string
  rateDate: string
  auctionSku: string
  tamllSweetLevel: number
  pics: string[]
  sellerId: number
}

interface TmallRateResponse {
  rateDetail: {
    rateCount: {
      total: number
      totalFuzzy: string
    } | null
    rateList: TmallRateItem[]
    paginator: {
      page: number
      lastPage: number
      items: number
    } | null
  }
}

/**
 * Fetch reviews from Tmall rate JSONP API via browser context.
 * Uses the browser's cookies for authentication.
 */
async function fetchRateApi(
  sessionId: string,
  itemId: string,
  sellerId: string,
  page: number,
  pageSize: number = 20,
): Promise<TmallRateResponse | null> {
  const result = await executeScript<string>(sessionId, `
    return new Promise((resolve) => {
      const cb = 'tmallRate_' + Date.now() + '_' + Math.random().toString(36).slice(2);
      window[cb] = function(data) {
        resolve(JSON.stringify(data));
        delete window[cb];
      };
      const s = document.createElement('script');
      s.src = 'https://rate.tmall.com/list_detail_rate.htm?itemId=${itemId}&sellerId=${sellerId}&order=3&currentPage=${page}&pageSize=${pageSize}&callback=' + cb;
      s.onerror = function() {
        resolve('SCRIPT_ERROR');
        delete window[cb];
      };
      document.body.appendChild(s);
      setTimeout(() => {
        if (window[cb]) {
          resolve('TIMEOUT');
          delete window[cb];
        }
      }, 15000);
    });
  `)

  if (!result || result === 'TIMEOUT' || result === 'SCRIPT_ERROR') {
    console.warn(`[tmall-browser] Rate API call failed: ${result}`)
    return null
  }

  try {
    return JSON.parse(result) as TmallRateResponse
  } catch {
    console.warn('[tmall-browser] Rate API response parse error')
    return null
  }
}

/**
 * Decode HTML entities in rate content (e.g. &mdash; → —)
 */
function decodeHtml(text: string): string {
  return text
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&hellip;/g, '…')
    .replace(/&#\d+;/g, (m) => {
      const code = parseInt(m.slice(2, -1))
      return String.fromCharCode(code)
    })
}

export async function scrapeTmallBrowser(
  productId: string,
  maxReviews: number,
): Promise<ScrapeResult<RawItem>> {
  const skuIds = getSkuIds()
  const skuParam = skuIds.length > 0 ? `&skuId=${skuIds[0]}` : ''
  const emptyResult: ScrapeResult<RawItem> = { items: [], loginRequired: false, totalRaw: 0, pagesScraped: 0 }

  const result = await withBrowserSession('tmall-browser', async (sessionId) => {
    const url = `https://detail.tmall.com/item.htm?id=${productId}${skuParam}`
    console.log(`[tmall-browser] Opening ${url}...`)

    await navigateTo(sessionId, url)
    await sleep(5000)

    // Check if redirected to login page
    let currentUrl = await getCurrentUrl(sessionId)
    if (currentUrl.includes('login.taobao.com') || currentUrl.includes('login.tmall.com')) {
      console.log('[tmall-browser] Redirected to login — trying auto-confirm...')

      // Try clicking "保持" / "快速进入" / "确认登录"
      const autoConfirmed = await executeScript<boolean>(sessionId, `
        const btns = document.querySelectorAll('button, a, div, span');
        for (const el of btns) {
          const t = el.textContent.trim();
          if ((t === '保持' || t === '快速进入' || t === '确认登录') && el.offsetHeight > 0) {
            el.click(); return true;
          }
        }
        return false;
      `)
      if (autoConfirmed) {
        console.log('[tmall-browser] Clicked auto-confirm, waiting...')
        await sleep(8000)
        currentUrl = await getCurrentUrl(sessionId)
      }

      if (currentUrl.includes('login.taobao.com') || currentUrl.includes('login.tmall.com')) {
        console.warn('[tmall-browser] ⚠ Login required — still on login page')
        console.warn('[tmall-browser] → Run: npm run browser:login:tmall')
        return { items: [] as RawItem[], loginRequired: true, loginReason: 'Redirected to login page', totalRaw: 0, pagesScraped: 0 } as ScrapeResult<RawItem>
      }

      console.log('[tmall-browser] Login confirmed, continuing...')
      await sleep(3000)
    }

    await waitForPageStable(sessionId)

    // Extract real sellerId from page data — never use the logged-in user's own ID
    const sellerId = await executeScript<string>(sessionId, `
      const html = document.documentElement.innerHTML;

      // Strategy 1: __INITIAL_DATA__ / SSR data (most reliable on new Tmall pages)
      const initMatch = html.match(/__INITIAL_DATA__\\s*=\\s*({[\\s\\S]*?});?\\s*<\\/script>/);
      if (initMatch) {
        try {
          const d = JSON.parse(initMatch[1]);
          // Common paths in Tmall's SSR data
          const paths = [
            d?.itemDO?.sellerId,
            d?.seller?.sellerId,
            d?.data?.itemDO?.sellerId,
            d?.data?.seller?.sellerId,
            d?.itemInfoModel?.itemInfoModel?.sellerId,
          ];
          for (const v of paths) {
            if (v && String(v).length > 3) return String(v);
          }
        } catch(e) {}
      }

      // Strategy 2: regex patterns in page HTML for sellerId specifically
      const sellerPatterns = [
        /["']sellerId["']\\s*:\\s*["'](\\d{5,})["']/,
        /["']sellerId["']\\s*:\\s*(\\d{5,})/,
        /sellerId=(\\d{5,})/,
        /seller_id["']?\\s*[:=]\\s*["']?(\\d{5,})/,
      ];
      for (const p of sellerPatterns) {
        const m = html.match(p);
        if (m && m[1]) return m[1];
      }

      // Strategy 3: look in shopId / userId within seller context (not buyer context)
      const shopMatch = html.match(/["']shopId["']\\s*:\\s*["']?(\\d{5,})/);
      if (shopMatch) return shopMatch[1];

      // DO NOT use 'unb' cookie — that is the logged-in buyer's own user ID, not the seller
      return '';
    `)

    if (!sellerId) {
      console.warn('[tmall-browser] sellerId not found in page data — cannot use rate API')
      console.warn('[tmall-browser] Falling back to DOM scraping...')
      // DOM fallback: try to scrape reviews directly from the rendered page
      const domReviews = await executeScript<Array<{ content: string; nick: string; date: string }>>(sessionId, `
        const reviews = [];
        // Scroll to reviews section
        const rateSection = document.querySelector('[class*="rate"], [class*="review"], [id*="rate"]');
        if (rateSection) rateSection.scrollIntoView();
        await new Promise(r => setTimeout(r, 2000));
        const cards = document.querySelectorAll('[class*="rate-card"], [class*="review-item"], [class*="rateList"] li');
        cards.forEach(card => {
          const content = (card.querySelector('[class*="content"], [class*="desc"], p') || {}).textContent || '';
          const nick = (card.querySelector('[class*="nick"], [class*="user"]') || {}).textContent || '';
          const date = (card.querySelector('[class*="date"], [class*="time"], time') || {}).textContent || '';
          if (content.trim().length > 5) reviews.push({ content: content.trim().slice(0, 2000), nick: nick.trim() || '天猫用户', date: date.trim() });
        });
        return reviews;
      `)
      const items: RawItem[] = (domReviews || []).slice(0, maxReviews).map(r => {
        const rawId = stableId(productId, r.content, r.nick)
        let publishedAt: string
        try { publishedAt = r.date ? new Date(r.date).toISOString() : new Date().toISOString() }
        catch { publishedAt = new Date().toISOString() }
        return {
          rawId, platform: 'tmall' as const,
          title: r.content.slice(0, 60) + (r.content.length > 60 ? '...' : ''),
          body: r.content, author: r.nick,
          url: `https://detail.tmall.com/item.htm?id=${productId}`, publishedAt,
          language: 'zh', rawCategory: 'review',
          extra: { source: 'dom-fallback', productId, sellerIdMissing: true },
        }
      })
      console.log(`[tmall-browser] DOM fallback: ${items.length} reviews`)
      return { items, loginRequired: false, totalRaw: items.length, pagesScraped: 0 } as ScrapeResult<RawItem>
    }
    console.log(`[tmall-browser] sellerId found: ${sellerId}`)

    // Fetch first page of reviews
    const firstPage = await fetchRateApi(sessionId, productId, sellerId, 1)
    if (!firstPage || !firstPage.rateDetail) {
      console.warn('[tmall-browser] Rate API returned no data')
      return emptyResult as ScrapeResult<RawItem>
    }

    const totalReviews = firstPage.rateDetail.rateCount?.total || 0
    console.log(`[tmall-browser] Rate API: ${totalReviews} total reviews`)

    const allRates: TmallRateItem[] = [...(firstPage.rateDetail.rateList || [])]
    let pagesScraped = 1
    console.log(`[tmall-browser] Page 1: ${allRates.length} reviews`)

    // Paginate
    const pageSize = 20
    const maxPages = Math.min(Math.ceil(maxReviews / pageSize), Math.ceil(totalReviews / pageSize))

    while (allRates.length < maxReviews && pagesScraped < maxPages) {
      pagesScraped++
      await sleep(1500 + Math.random() * 1000) // Rate limit

      const pageData = await fetchRateApi(sessionId, productId, sellerId, pagesScraped, pageSize)
      if (!pageData?.rateDetail?.rateList?.length) {
        console.log(`[tmall-browser] Page ${pagesScraped}: no more reviews`)
        break
      }

      allRates.push(...pageData.rateDetail.rateList)
      console.log(`[tmall-browser] Page ${pagesScraped}: +${pageData.rateDetail.rateList.length} reviews (${allRates.length} total)`)
    }

    console.log(`[tmall-browser] Total: ${allRates.length} reviews extracted`)

    // Convert to RawItem[]
    const items: RawItem[] = allRates.slice(0, maxReviews).map(r => {
      const content = decodeHtml(r.rateContent || '')
      const rawId = r.id ? `tmall-${r.id}` : stableId(productId, content, r.displayUserNick || '')

      let publishedAt: string
      try {
        publishedAt = r.rateDate ? new Date(r.rateDate).toISOString() : new Date().toISOString()
      } catch {
        publishedAt = new Date().toISOString()
      }

      return {
        rawId,
        platform: 'tmall' as const,
        title: content.slice(0, 60) + (content.length > 60 ? '...' : ''),
        body: content,
        author: r.displayUserNick || '天猫用户',
        url: `https://detail.tmall.com/item.htm?id=${productId}`,
        publishedAt,
        language: 'zh',
        rawCategory: 'review',
        extra: {
          source: 'rate-api',
          productId,
          skuId: skuIds[0] || undefined,
          sku: r.auctionSku || undefined,
          sweetLevel: r.tamllSweetLevel || undefined,
          pics: r.pics?.length || 0,
          sellerId: r.sellerId || undefined,
        },
      }
    })

    return { items, loginRequired: false, totalRaw: totalReviews, pagesScraped } as ScrapeResult<RawItem>
  })

  return result || emptyResult
}
