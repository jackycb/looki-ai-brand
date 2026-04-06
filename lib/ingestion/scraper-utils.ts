/**
 * Shared utilities for web scraping adapters.
 * Provides fetch-with-headers, retry, and rate-limit helpers.
 */

const USER_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
]

function randomUA(): string {
  return USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)]
}

/** Delay for rate limiting */
export function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/** Fetch a page with browser-like headers. Retries once on failure. */
export async function fetchPage(url: string, opts?: {
  headers?: Record<string, string>
  timeout?: number
  retries?: number
}): Promise<string> {
  const { headers = {}, timeout = 15000, retries = 1 } = opts || {}

  const baseHeaders: Record<string, string> = {
    'User-Agent': randomUA(),
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9,zh-CN;q=0.8,zh;q=0.7',
    'Accept-Encoding': 'identity',
    'Cache-Control': 'no-cache',
    ...headers,
  }

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeout)

      const res = await fetch(url, {
        headers: baseHeaders,
        signal: controller.signal,
        redirect: 'follow',
      })
      clearTimeout(timer)

      if (!res.ok) {
        throw new Error(`HTTP ${res.status} for ${url}`)
      }

      return await res.text()
    } catch (err) {
      if (attempt < retries) {
        await delay(2000 + Math.random() * 2000)
        continue
      }
      throw err
    }
  }

  throw new Error(`fetchPage exhausted retries for ${url}`)
}

/** Fetch JSON from an API endpoint with standard headers */
export async function fetchJson<T = unknown>(url: string, opts?: {
  headers?: Record<string, string>
  timeout?: number
}): Promise<T> {
  const html = await fetchPage(url, {
    ...opts,
    headers: {
      'Accept': 'application/json',
      ...opts?.headers,
    },
  })
  return JSON.parse(html)
}

/** Extract text between two markers in HTML (simple, no cheerio needed) */
export function extractBetween(html: string, start: string, end: string): string | null {
  const i = html.indexOf(start)
  if (i === -1) return null
  const j = html.indexOf(end, i + start.length)
  if (j === -1) return null
  return html.slice(i + start.length, j)
}

/** Strip HTML tags */
export function stripTags(html: string): string {
  return html.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
}

/** Clean whitespace */
export function cleanText(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}
