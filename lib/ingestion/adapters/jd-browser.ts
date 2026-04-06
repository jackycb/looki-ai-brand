/**
 * JD.com Browser Scraper — ChromeDriver + Comment API.
 *
 * Strategy (verified on real JD page):
 *   1. Open product page in logged-in browser (for cookies)
 *   2. Call club.jd.com/comment/skuProductPageComments JSONP API
 *   3. Parse comments array from API response
 *   4. Paginate through pages
 *
 * The API returns structured data (content, creationTime, nickname, etc.)
 * More reliable than DOM scraping, especially for pagination.
 *
 * API: club.jd.com/comment/skuProductPageComments.action
 *   ?productId=XXX&score=0&sortType=5&page=0&pageSize=10
 */

import { createHash } from 'crypto'
import type { RawItem } from '../types'
import type { ScrapeResult } from '../browser/types'
import {
  withBrowserSession,
  navigateTo,
  sleep,
  executeScript,
  scrollDown,
  checkLoginState,
  waitForPageStable,
  isHeadless,
} from '../browser/session'

function stableId(productId: string, content: string, author: string): string {
  const hash = createHash('md5').update(`jd:${productId}:${author}:${content}`).digest('hex').slice(0, 12)
  return `jd-${productId}-${hash}`
}

interface JdComment {
  id: number
  guid: string
  content: string
  creationTime: string
  nickname: string
  productColor: string
  productSize: string
  score: number
  usefulVoteCount: number
  replyCount: number
  imageCount: number
}

interface JdCommentResponse {
  productCommentSummary?: {
    commentCount: number
    goodCount: number
    generalCount: number
    poorCount: number
    goodRate: number
  }
  comments: JdComment[]
  maxPage: number
}

/**
 * Decode HTML entities in JD comment content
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
    .replace(/&ldquo;/g, '\u201c')
    .replace(/&rdquo;/g, '\u201d')
    .replace(/&hellip;/g, '…')
    .replace(/&#\d+;/g, (m) => {
      const code = parseInt(m.slice(2, -1))
      return String.fromCharCode(code)
    })
}

/**
 * Fetch comments from JD Comment API via browser context.
 * Tries fetch() first (faster), falls back to JSONP script injection.
 */
async function fetchCommentApi(
  sessionId: string,
  productId: string,
  page: number,
  pageSize: number = 10,
): Promise<JdCommentResponse | null> {
  // Strategy A: fetch() with browser cookies (works if CORS allows)
  // In headless mode, use shorter timeouts — DOM fallback is more reliable
  const headless = isHeadless()
  const jsTimeout = headless ? 8000 : 15000
  const scriptTimeout = headless ? 12000 : 30000

  const result = await executeScript<string>(sessionId, `
    return (async () => {
      const url = 'https://club.jd.com/comment/skuProductPageComments.action?productId=${productId}&score=0&sortType=5&page=${page}&pageSize=${pageSize}&isShadowSku=0&fold=1';
      // Try fetch first
      try {
        const r = await fetch(url, { credentials: 'include' });
        if (r.ok) {
          const text = await r.text();
          if (text && text.length > 10 && !text.includes('系统繁忙')) return text;
        }
      } catch(e) {}
      // Fallback: JSONP script injection
      return new Promise((resolve) => {
        const cb = 'jdCmt_' + Date.now() + '_' + Math.random().toString(36).slice(2);
        window[cb] = function(data) { resolve(JSON.stringify(data)); delete window[cb]; };
        const s = document.createElement('script');
        s.src = url + '&callback=' + cb;
        s.onerror = function() { resolve('SCRIPT_ERROR'); delete window[cb]; };
        document.body.appendChild(s);
        setTimeout(() => { if (window[cb]) { resolve('TIMEOUT'); delete window[cb]; } }, ${jsTimeout});
      });
    })();
  `, [], scriptTimeout)

  if (!result || result === 'TIMEOUT' || result === 'SCRIPT_ERROR') {
    console.warn(`[jd-browser] Comment API failed: ${result}`)
    return null
  }

  try {
    return JSON.parse(result) as JdCommentResponse
  } catch {
    // Could be JSONP wrapped in callback — try to extract
    const match = result.match(/\((\{.*\})\)/)
    if (match) {
      try { return JSON.parse(match[1]) as JdCommentResponse } catch {}
    }
    console.warn('[jd-browser] Comment API parse error, response:', result.slice(0, 100))
    return null
  }
}

export async function scrapeJdBrowser(
  productId: string,
  maxReviews: number,
): Promise<ScrapeResult<RawItem>> {
  const emptyResult: ScrapeResult<RawItem> = { items: [], loginRequired: false, totalRaw: 0, pagesScraped: 0 }

  const result = await withBrowserSession('jd-browser', async (sessionId) => {
    const url = `https://item.jd.com/${productId}.html`
    console.log(`[jd-browser] Opening ${url}...`)

    await navigateTo(sessionId, url)
    await waitForPageStable(sessionId)

    // Check login state
    const loginCheck = await checkLoginState(sessionId, 'jd')
    if (!loginCheck.loggedIn) {
      console.warn(`[jd-browser] ⚠ Login required: ${loginCheck.reason}`)
      console.warn(`[jd-browser] → Run: npx tsx scripts/browser-login.ts --platform jd`)
      return { items: [] as RawItem[], loginRequired: true, loginReason: loginCheck.reason, totalRaw: 0, pagesScraped: 0 } as ScrapeResult<RawItem>
    }
    if (loginCheck.username) console.log(`[jd-browser] Logged in as: ${loginCheck.username}`)

    // === Strategy 1: Comment API (fast, paginated) ===
    // In headless mode, API often times out — try once then fall through to DOM quickly
    let firstPage = await fetchCommentApi(sessionId, productId, 0)
    if (!firstPage || !firstPage.comments?.length) {
      if (!isHeadless()) {
        console.log('[jd-browser] API call failed, retrying...')
        await sleep(3000)
        firstPage = await fetchCommentApi(sessionId, productId, 0)
      } else {
        console.log('[jd-browser] API failed in headless — skipping retry, using DOM fallback')
      }
    }

    if (firstPage?.comments?.length) {
      // API works — use API mode
      const totalComments = firstPage.productCommentSummary?.commentCount || 0
      const maxPage = firstPage.maxPage || 0
      console.log(`[jd-browser] Comment API: ${totalComments} total, ${maxPage} pages`)

      const allApiComments: JdComment[] = [...firstPage.comments]
      let pagesScraped = 1
      console.log(`[jd-browser] Page 1: ${allApiComments.length} comments`)

      const pagesToFetch = Math.min(maxPage, Math.ceil(maxReviews / 10))
      while (allApiComments.length < maxReviews && pagesScraped < pagesToFetch) {
        await sleep(2000 + Math.random() * 2000)
        const pageData = await fetchCommentApi(sessionId, productId, pagesScraped)
        if (!pageData?.comments?.length) {
          console.log(`[jd-browser] Page ${pagesScraped + 1}: no more`)
          break
        }
        allApiComments.push(...pageData.comments)
        pagesScraped++
        console.log(`[jd-browser] Page ${pagesScraped}: +${pageData.comments.length} (${allApiComments.length} total)`)
      }

      console.log(`[jd-browser] API total: ${allApiComments.length} comments`)

      const items: RawItem[] = allApiComments.slice(0, maxReviews).map(c => {
        const content = decodeHtml(c.content || '')
        const rawId = c.guid ? `jd-${c.guid}` : (c.id ? `jd-${c.id}` : stableId(productId, content, c.nickname || ''))
        let publishedAt: string
        try { publishedAt = c.creationTime ? new Date(c.creationTime).toISOString() : new Date().toISOString() }
        catch { publishedAt = new Date().toISOString() }
        return {
          rawId, platform: 'jd' as const,
          title: content.slice(0, 60) + (content.length > 60 ? '...' : ''),
          body: content, author: c.nickname || '京东用户',
          url: `https://item.jd.com/${productId}.html`, publishedAt,
          language: 'zh', rawCategory: 'review',
          extra: { source: 'comment-api', productId, score: c.score || undefined, color: c.productColor || undefined },
        }
      })
      return { items, loginRequired: false, totalRaw: totalComments, pagesScraped } as ScrapeResult<RawItem>
    }

    // === Strategy 2: DOM scraping fallback (when API is rate-limited) ===
    console.log('[jd-browser] API unavailable — falling back to DOM scraping...')

    // Scroll to 大家评 section
    for (let i = 0; i < 6; i++) { await scrollDown(sessionId, 500); await sleep(500) }
    await sleep(2000)

    // Click "全部评价" to open overlay modal
    const clickedOverlay = await executeScript<boolean>(sessionId, `
      const btn = document.querySelector('.all-btn, [class*="all-btn"]');
      if (btn) { btn.click(); return true; }
      const allEls = document.querySelectorAll('div, a, button, span');
      for (const el of allEls) {
        if (el.textContent.trim() === '全部评价' && el.offsetHeight > 0 && el.offsetHeight < 80) {
          el.click(); return true;
        }
      }
      return false;
    `)

    if (clickedOverlay) {
      console.log('[jd-browser] Opened review overlay — extracting via DOM...')
      await sleep(3000)
    }

    // Extract comments from overlay
    const domComments = await executeScript<Array<{ content: string; nickname: string; date: string }>>(sessionId, `
      const comments = [];
      const overlay = document.querySelector('.jdc-page-overlay, [class*="rateListBox"]');
      const container = overlay || document;
      const cards = container.querySelectorAll('.jdc-pc-rate-card, .comment-root .list .item');
      cards.forEach(card => {
        let content = '';
        const descEl = card.querySelector('.jdc-pc-rate-card-main-desc, .jdc-pc-rate-card-content, .info');
        if (descEl) content = descEl.textContent.trim();
        if (!content || content.length < 5) return;
        let nickname = '';
        const nickEl = card.querySelector('.jdc-pc-rate-card-nick, .nickname');
        if (nickEl) nickname = nickEl.textContent.trim();
        comments.push({ content: content.slice(0, 2000), nickname: nickname || '京东用户', date: '' });
      });
      return comments;
    `)

    // Scroll inside overlay to get more
    const seenContent = new Set<string>()
    interface DomComment { content: string; nickname: string; date: string }
    const allDom: DomComment[] = []
    for (const c of domComments) {
      const key = c.content.slice(0, 80)
      if (!seenContent.has(key)) { seenContent.add(key); allDom.push(c) }
    }
    console.log(`[jd-browser] DOM initial: ${allDom.length} comments`)

    // Scroll + paginate overlay for more
    if (clickedOverlay) {
      let noNew = 0
      for (let round = 0; round < 80 && allDom.length < maxReviews && noNew < 6; round++) {
        // Try scrolling the overlay's scrollable container
        const scrolled = await executeScript<boolean>(sessionId, `
          const overlay = document.querySelector('.jdc-page-overlay, [class*="rateListBox"]');
          if (!overlay) return false;
          // Find the scrollable child
          for (const el of overlay.querySelectorAll('div')) {
            if (el.scrollHeight > el.clientHeight + 50 && el.clientHeight > 100) {
              const s = window.getComputedStyle(el);
              if (s.overflowY === 'auto' || s.overflowY === 'scroll' || s.overflow === 'auto' || s.overflow === 'scroll') {
                const b = el.scrollTop; el.scrollTop += 800; return el.scrollTop > b;
              }
            }
          }
          // Fallback: scroll the overlay itself
          const b = overlay.scrollTop; overlay.scrollTop += 800; return overlay.scrollTop > b;
        `)

        if (!scrolled) {
          // Try clicking "next page" / pagination buttons inside overlay
          const clickedNext = await executeScript<boolean>(sessionId, `
            const overlay = document.querySelector('.jdc-page-overlay, [class*="rateListBox"]');
            const container = overlay || document;
            // Look for next page button
            const nextSelectors = [
              '.jdc-page-next', '.next', '[class*="next"]',
              '.jdc-pagination .jdc-page-item:last-child',
              'button[class*="next"]', 'a[class*="next"]',
            ];
            for (const sel of nextSelectors) {
              const btn = container.querySelector(sel);
              if (btn && btn.offsetHeight > 0) { btn.click(); return true; }
            }
            // Try finding "下一页" text
            const allBtns = container.querySelectorAll('button, a, span, div');
            for (const b of allBtns) {
              const t = b.textContent.trim();
              if ((t === '下一页' || t === '>' || t === '›' || t === '>>') && b.offsetHeight > 0 && b.offsetHeight < 60) {
                b.click(); return true;
              }
            }
            return false;
          `)
          if (clickedNext) {
            console.log(`[jd-browser] Clicked next page in overlay`)
            await sleep(2500)
            noNew = 0
          } else {
            noNew++
            await sleep(1000)
            continue
          }
        } else {
          await sleep(1500)
        }

        // Extract all visible comments
        const more = await executeScript<DomComment[]>(sessionId, `
          const comments = [];
          const overlay = document.querySelector('.jdc-page-overlay, [class*="rateListBox"]');
          const container = overlay || document;
          // Try multiple card selectors
          const cards = container.querySelectorAll('.jdc-pc-rate-card, [class*="rate-card"], [class*="comment-item"], .comment-root .list .item');
          cards.forEach(card => {
            const descEl = card.querySelector('.jdc-pc-rate-card-main-desc, .jdc-pc-rate-card-content, [class*="desc"], [class*="content"], .info, p');
            const content = descEl ? descEl.textContent.trim() : '';
            if (!content || content.length < 5) return;
            const nickEl = card.querySelector('.jdc-pc-rate-card-nick, [class*="nick"], [class*="user-name"]');
            const dateEl = card.querySelector('.jdc-pc-rate-card-time, [class*="time"], [class*="date"], time');
            comments.push({
              content: content.slice(0, 2000),
              nickname: (nickEl ? nickEl.textContent.trim() : '') || '京东用户',
              date: dateEl ? dateEl.textContent.trim() : '',
            });
          });
          return comments;
        `)
        let added = 0
        for (const c of more) {
          const key = c.content.slice(0, 80)
          if (!seenContent.has(key)) { seenContent.add(key); allDom.push(c); added++ }
        }
        if (added === 0) {
          noNew++
        } else {
          noNew = 0
          if (round % 3 === 0) console.log(`[jd-browser] DOM scroll ${round}: ${allDom.length} total`)
        }
      }
    }

    console.log(`[jd-browser] DOM total: ${allDom.length} comments`)

    const items: RawItem[] = allDom.slice(0, maxReviews).map(c => {
      const rawId = stableId(productId, c.content, c.nickname)
      let publishedAt: string
      try { publishedAt = c.date ? new Date(c.date).toISOString() : new Date().toISOString() }
      catch { publishedAt = new Date().toISOString() }
      return {
        rawId, platform: 'jd' as const,
        title: c.content.slice(0, 60) + (c.content.length > 60 ? '...' : ''),
        body: c.content, author: c.nickname,
        url: `https://item.jd.com/${productId}.html`, publishedAt,
        language: 'zh', rawCategory: 'review',
        extra: { source: 'browser-dom', productId },
      }
    })
    return { items, loginRequired: false, totalRaw: allDom.length, pagesScraped: 0 } as ScrapeResult<RawItem>
  })

  return result || emptyResult
}
