/**
 * Amazon Browser Scraper — ChromeDriver-based review extraction (stub).
 *
 * Architecture-ready for future implementation.
 * Amazon is lower priority as their anti-bot is less aggressive with simple HTTP scraping.
 *
 * Requires: ChromeDriver running externally (CHROMEDRIVER_URL)
 */

import { createHash } from 'crypto'
import type { RawItem } from '../types'
import type { ScrapeResult } from '../browser/types'
import {
  withBrowserSession,
  navigateTo,
  sleep,
  executeScript,
  clickSelector,
  scrollDown,
  checkLoginState,
  waitForPageStable,
} from '../browser/session'

function stableId(asin: string, content: string, author: string): string {
  const hash = createHash('md5').update(`amazon:${asin}:${author}:${content}`).digest('hex').slice(0, 12)
  return `amz-${asin}-${hash}`
}

interface ExtractedReview {
  id: string
  title: string
  content: string
  author: string
  date: string
  rating: number
}

async function extractReviewsFromPage(sessionId: string): Promise<ExtractedReview[]> {
  return executeScript<ExtractedReview[]>(sessionId, `
    const reviews = [];
    const nodes = document.querySelectorAll('[data-hook="review"]');
    nodes.forEach(node => {
      const id = node.getAttribute('id') || '';
      const titleEl = node.querySelector('[data-hook="review-title"] span:last-child');
      const title = titleEl ? titleEl.textContent.trim() : '';
      const bodyEl = node.querySelector('[data-hook="review-body"] span');
      const content = bodyEl ? bodyEl.textContent.trim() : '';
      if (!content && !title) return;
      const authorEl = node.querySelector('.a-profile-name');
      const author = authorEl ? authorEl.textContent.trim() : 'Amazon Customer';
      const dateEl = node.querySelector('[data-hook="review-date"]');
      const dateText = dateEl ? dateEl.textContent.trim() : '';
      const dateMatch = dateText.match(/on\\s+(.+)$/);
      const date = dateMatch ? dateMatch[1] : '';
      let rating = 0;
      const starEl = node.querySelector('[data-hook="review-star-rating"]');
      if (starEl) {
        const match = (starEl.className || '').match(/a-star-(\\d)/);
        if (match) rating = parseInt(match[1]);
      }
      reviews.push({ id, title, content, author, date, rating });
    });
    return reviews;
  `)
}

export async function scrapeAmazonBrowser(
  asin: string,
  maxReviews: number,
): Promise<ScrapeResult<RawItem>> {
  const emptyResult: ScrapeResult<RawItem> = {
    items: [], loginRequired: false, totalRaw: 0, pagesScraped: 0,
  }

  const result = await withBrowserSession('amazon-browser', async (sessionId) => {
    const url = `https://www.amazon.com/product-reviews/${asin}/?sortBy=recent&filterByStar=all_stars`
    console.log(`[amazon-browser] Opening ${url}...`)

    await navigateTo(sessionId, url)
    await waitForPageStable(sessionId)

    const allReviews: ExtractedReview[] = []
    const seenContent = new Set<string>()
    let pagesScraped = 0
    const maxPages = Math.ceil(maxReviews / 10)

    const firstPage = await extractReviewsFromPage(sessionId)
    for (const r of firstPage) {
      const key = (r.content || r.title).slice(0, 80)
      if (!seenContent.has(key)) {
        seenContent.add(key)
        allReviews.push(r)
      }
    }
    pagesScraped = 1
    console.log(`[amazon-browser] Page 1: ${firstPage.length} reviews (${allReviews.length} unique)`)

    while (allReviews.length < maxReviews && pagesScraped < maxPages) {
      const nextClicked = await clickSelector(sessionId, '.a-pagination .a-last:not(.a-disabled) a', 2000)
      if (!nextClicked) break

      pagesScraped++
      await sleep(2000 + Math.random() * 1500)

      const pageReviews = await extractReviewsFromPage(sessionId)
      let added = 0
      for (const r of pageReviews) {
        const key = (r.content || r.title).slice(0, 80)
        if (!seenContent.has(key)) {
          seenContent.add(key)
          allReviews.push(r)
          added++
        }
      }
      if (added === 0) break
      console.log(`[amazon-browser] Page ${pagesScraped}: +${added} reviews (${allReviews.length} total)`)
    }

    console.log(`[amazon-browser] Total: ${allReviews.length} unique reviews extracted`)

    const items: RawItem[] = allReviews.slice(0, maxReviews).map(r => {
      const rawId = r.id ? `amz-${r.id}` : stableId(asin, r.content || r.title, r.author)
      let publishedAt: string
      try { publishedAt = r.date ? new Date(r.date).toISOString() : new Date().toISOString() }
      catch { publishedAt = new Date().toISOString() }

      return {
        rawId,
        platform: 'amazon' as const,
        title: r.title || (r.content.slice(0, 60) + (r.content.length > 60 ? '...' : '')),
        body: r.content || r.title,
        author: r.author,
        url: `https://www.amazon.com/dp/${asin}`,
        publishedAt,
        language: 'en',
        rawCategory: 'review',
        extra: { rating: r.rating, source: 'browser-dom', asin },
      }
    })

    return { items, loginRequired: false, totalRaw: firstPage.length, pagesScraped } as ScrapeResult<RawItem>
  })

  return result || emptyResult
}
