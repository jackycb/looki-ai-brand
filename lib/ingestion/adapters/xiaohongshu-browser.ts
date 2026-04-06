/**
 * Xiaohongshu (小红书) Browser Scraper — ChromeDriver-based note extraction.
 *
 * Strategy:
 *   1. Navigate to search results with logged-in profile
 *   2. Check login state — abort with login_required if not logged in
 *   3. Extract note cards from search results (title, desc, author, url)
 *   4. Scroll to load more results
 *
 * This scraper focuses on note-level content (not individual comments).
 * XHS requires login to see search results and note content.
 *
 * Requires:
 *   - ChromeDriver running externally (CHROMEDRIVER_URL)
 *   - Logged-in profile in CHROME_USER_DATA_DIR (use scripts/browser-login.ts)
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
  scrollDown,
  findElement,
  checkLoginState,
  waitForPageStable,
} from '../browser/session'

/** Generate a stable ID from note content */
function stableId(keyword: string, content: string, author: string): string {
  const hash = createHash('md5').update(`xhs:${keyword}:${author}:${content}`).digest('hex').slice(0, 12)
  return `xhs-${hash}`
}

interface ExtractedNote {
  id: string
  title: string
  desc: string
  author: string
  likes: string
  url: string
}

/**
 * Extract note cards from the current XHS search page.
 * XHS uses React/Vue and renders search results dynamically.
 */
async function extractNotesFromPage(sessionId: string): Promise<ExtractedNote[]> {
  return executeScript<ExtractedNote[]>(sessionId, `
    const notes = [];
    const seen = new Set();

    // Strategy 1: Standard note-item layout
    let nodes = document.querySelectorAll('.note-item, section.note-item');

    // Strategy 2: Newer XHS layout with data attributes
    if (nodes.length === 0) {
      nodes = document.querySelectorAll('[class*="noteItem"], [class*="NoteItem"], [data-type="note"]');
    }

    // Strategy 3: Search result cards
    if (nodes.length === 0) {
      nodes = document.querySelectorAll('.search-result-item, .feeds-page .note-item, [class*="searchResult"]');
    }

    // Strategy 4: Generic card-based layout (XHS waterfall)
    if (nodes.length === 0) {
      nodes = document.querySelectorAll('[class*="card"][class*="note"], a[href*="/explore/"], a[href*="/search_result/"]');
    }

    // Strategy 5: Try to find any container with note-like links
    if (nodes.length === 0) {
      const links = document.querySelectorAll('a[href*="/explore/"]');
      const containers = new Set();
      links.forEach(link => {
        const parent = link.closest('[class*="note"], [class*="card"], [class*="item"], section');
        if (parent) containers.add(parent);
      });
      nodes = Array.from(containers);
    }

    nodes.forEach(node => {
      // Title
      const titleSelectors = [
        '.title', 'h3', '.note-title',
        '[class*="title"]', '[class*="Title"]',
        'a .content-wrapper .title-text',
      ];
      let title = '';
      for (const sel of titleSelectors) {
        const el = node.querySelector(sel);
        if (el) {
          const text = el.textContent.trim();
          if (text.length > 2) { title = text; break; }
        }
      }

      // Description / preview text
      const descSelectors = [
        '.desc', '.note-desc', 'p',
        '[class*="desc"]', '[class*="Desc"]',
        '.content-text',
      ];
      let desc = '';
      for (const sel of descSelectors) {
        const el = node.querySelector(sel);
        if (el) {
          const text = el.textContent.trim();
          if (text.length > 2 && text !== title) { desc = text; break; }
        }
      }

      if (!title && !desc) return;

      // Author
      const authorSelectors = [
        '.author', '.nickname', '.user-name',
        '[class*="author"]', '[class*="nick"]', '[class*="userName"]',
        '.user-info .name',
      ];
      let author = '';
      for (const sel of authorSelectors) {
        const el = node.querySelector(sel);
        if (el) {
          const text = el.textContent.trim();
          if (text.length > 0) { author = text; break; }
        }
      }

      // Likes count
      const likesSelectors = [
        '.like-count', '.engagement',
        '[class*="like"]', '[class*="Like"]',
        '.count',
      ];
      let likes = '';
      for (const sel of likesSelectors) {
        const el = node.querySelector(sel);
        if (el) { likes = el.textContent.trim(); break; }
      }

      // Note URL
      const linkEl = node.querySelector('a[href*="explore"], a[href*="discovery"]') || (node.tagName === 'A' ? node : null);
      const href = linkEl ? (linkEl.getAttribute('href') || '') : '';
      const noteIdMatch = href.match(/\\/explore\\/(\\w+)/) || href.match(/\\/discovery\\/item\\/(\\w+)/);
      const id = noteIdMatch ? noteIdMatch[1] : '';
      const fullUrl = id ? 'https://www.xiaohongshu.com/explore/' + id : '';

      // Dedup by content
      const key = (title + desc).slice(0, 80);
      if (seen.has(key)) return;
      seen.add(key);

      notes.push({
        id,
        title: title.slice(0, 200),
        desc: desc.slice(0, 1000),
        author: author || '小红书用户',
        likes,
        url: fullUrl,
      });
    });

    return notes;
  `)
}

/**
 * Scrape XHS search results via ChromeDriver with logged-in profile.
 */
export async function scrapeXhsBrowser(
  keyword: string,
  maxPosts: number,
): Promise<ScrapeResult<RawItem>> {
  const emptyResult: ScrapeResult<RawItem> = {
    items: [], loginRequired: false, totalRaw: 0, pagesScraped: 0,
  }

  const result = await withBrowserSession('xhs-browser', async (sessionId) => {
    const url = `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(keyword)}&source=web_search_result_notes`
    console.log(`[xhs-browser] Searching "${keyword}"...`)

    await navigateTo(sessionId, url)
    await sleep(5000)

    // Check if redirected to login page
    const currentUrl = await getCurrentUrl(sessionId)
    if (currentUrl.includes('/login') || currentUrl.includes('passport')) {
      console.warn(`[xhs-browser] ⚠ Login required: redirected to login page`)
      console.warn(`[xhs-browser] → Run: npx tsx scripts/browser-login.ts --platform xhs`)
      return {
        items: [] as RawItem[],
        loginRequired: true,
        loginReason: 'Redirected to login page',
        totalRaw: 0,
        pagesScraped: 0,
      } as ScrapeResult<RawItem>
    }

    // Check for login modal overlay (prominent, covers content)
    const hasLoginModal = await executeScript<boolean>(sessionId, `
      // Check for login modal that covers the page
      const modals = document.querySelectorAll('[class*="loginModal"], [class*="LoginModal"], .login-modal');
      for (const m of modals) {
        const rect = m.getBoundingClientRect();
        const style = window.getComputedStyle(m);
        if (rect.width > 200 && rect.height > 200 && style.display !== 'none' && style.visibility !== 'hidden') {
          return true;
        }
      }
      // Check for full-page login prompt text
      const body = document.body.innerText.slice(0, 2000);
      if (body.includes('登录小红书') || body.includes('登录即可查看')) {
        // But only if there's no search result content
        const hasResults = document.querySelectorAll('[class*="note"], [class*="card"], a[href*="explore"]').length;
        if (hasResults < 2) return true;
      }
      return false;
    `)

    if (hasLoginModal) {
      console.warn(`[xhs-browser] ⚠ Login required: login modal detected`)
      console.warn(`[xhs-browser] → Run: npx tsx scripts/browser-login.ts --platform xhs`)
      return {
        items: [] as RawItem[],
        loginRequired: true,
        loginReason: 'Login modal detected',
        totalRaw: 0,
        pagesScraped: 0,
      } as ScrapeResult<RawItem>
    }

    const allNotes: ExtractedNote[] = []
    const seenContent = new Set<string>()
    let pagesScraped = 0

    // Extract from initial page
    await sleep(2000)  // Extra wait for search results to render
    const firstPage = await extractNotesFromPage(sessionId)
    for (const n of firstPage) {
      const key = (n.title + n.desc).slice(0, 80)
      if (!seenContent.has(key)) {
        seenContent.add(key)
        allNotes.push(n)
      }
    }
    pagesScraped = 1
    console.log(`[xhs-browser] Initial: ${firstPage.length} found, ${allNotes.length} unique`)

    // Scroll to load more (XHS uses infinite scroll)
    let noNewCount = 0
    const maxScrolls = Math.ceil(maxPosts / 10)
    while (allNotes.length < maxPosts && pagesScraped < maxScrolls && noNewCount < 3) {
      await scrollDown(sessionId, 800)
      await sleep(2000 + Math.random() * 1000)

      const scrollNotes = await extractNotesFromPage(sessionId)
      let added = 0
      for (const n of scrollNotes) {
        const key = (n.title + n.desc).slice(0, 80)
        if (!seenContent.has(key)) {
          seenContent.add(key)
          allNotes.push(n)
          added++
        }
      }

      pagesScraped++
      if (added === 0) {
        noNewCount++
      } else {
        noNewCount = 0
        console.log(`[xhs-browser] Scroll ${pagesScraped}: +${added} notes (${allNotes.length} total)`)
      }
    }

    console.log(`[xhs-browser] Total: ${allNotes.length} unique notes for "${keyword}"`)

    // Convert to RawItem[]
    const items: RawItem[] = allNotes.slice(0, maxPosts).map(n => {
      const rawId = n.id || stableId(keyword, n.title + n.desc, n.author)
      const content = n.desc || n.title

      return {
        rawId,
        platform: 'xiaohongshu' as const,
        title: n.title || content.slice(0, 60) + (content.length > 60 ? '...' : ''),
        body: content,
        author: n.author,
        url: n.url || 'https://www.xiaohongshu.com',
        publishedAt: new Date().toISOString(),
        language: 'zh',
        rawCategory: 'post',
        extra: { source: 'browser-dom', keyword, likes: n.likes || undefined },
      }
    })

    return {
      items,
      loginRequired: false,
      totalRaw: firstPage.length,
      pagesScraped,
    } as ScrapeResult<RawItem>
  })

  return result || emptyResult
}
