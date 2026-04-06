/**
 * ChromeDriver WebDriver client — W3C WebDriver protocol over HTTP.
 *
 * Connects to an already-running ChromeDriver instance.
 * Does NOT start ChromeDriver — assumes external process.
 *
 * Key features:
 *   - Persistent user-data-dir for login state reuse
 *   - Anti-detection: disable automation flags, real user-agent
 *   - headless=false support for first-time manual login
 *   - Login state detection per platform
 *
 * Config (env):
 *   CHROMEDRIVER_URL       — endpoint (default: http://127.0.0.1:9515)
 *   CHROME_HEADLESS        — "true"|"false" (default: true)
 *   CHROME_USER_DATA_DIR   — persistent profile dir (default: ./data/browser/profile)
 *   CHROME_BINARY_PATH     — Chrome binary (optional, auto-detect)
 *   BROWSER_PAGE_TIMEOUT_MS — page load timeout (default: 30000)
 */

import { resolve } from 'path'
import type { BrowserPlatform, LoginCheckResult } from './types'
import { LOGIN_PATTERNS } from './types'

// ─── Config helpers ───

export function getChromeDriverUrl(): string {
  return process.env.CHROMEDRIVER_URL || 'http://127.0.0.1:9515'
}

export function isHeadless(): boolean {
  return (process.env.CHROME_HEADLESS || 'true').toLowerCase() !== 'false'
}

export function getUserDataDir(): string {
  const dir = process.env.CHROME_USER_DATA_DIR || './data/browser/profile'
  return resolve(dir)
}

function getBinaryPath(): string | undefined {
  return process.env.CHROME_BINARY_PATH || undefined
}

export function getPageTimeout(): number {
  const env = process.env.BROWSER_PAGE_TIMEOUT_MS
  if (env) { const n = parseInt(env, 10); if (!isNaN(n) && n > 0) return n }
  return 30000
}

// ─── Availability check ───

export async function isChromeDriverAvailable(): Promise<boolean> {
  try {
    const res = await fetch(`${getChromeDriverUrl()}/status`, { signal: AbortSignal.timeout(3000) })
    if (!res.ok) return false
    const data = await res.json()
    return data?.value?.ready === true
  } catch {
    return false
  }
}

// ─── Session management ───

/**
 * Create a new ChromeDriver session with anti-detection and persistent profile.
 * The same user-data-dir is reused across sessions to preserve login cookies.
 */
export async function createSession(): Promise<string> {
  const baseUrl = getChromeDriverUrl()
  const headless = isHeadless()
  const userDataDir = getUserDataDir()
  const binary = getBinaryPath()

  const chromeArgs: string[] = [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    // Anti-detection
    '--disable-blink-features=AutomationControlled',
    '--disable-infobars',
    // Persistent profile for login state
    `--user-data-dir=${userDataDir}`,
    // Language
    '--lang=zh-CN',
    // Window size for consistent rendering
    '--window-size=1440,900',
  ]

  if (headless) {
    chromeArgs.push('--headless=new')
    // Only disable GPU in headless to avoid rendering issues
    chromeArgs.push('--disable-gpu')
  }

  const capabilities: Record<string, unknown> = {
    browserName: 'chrome',
    'goog:chromeOptions': {
      args: chromeArgs,
      ...(binary ? { binary } : {}),
      excludeSwitches: ['enable-automation', 'enable-logging'],
      useAutomationExtension: false,
      prefs: {
        'credentials_enable_service': false,
        'profile.password_manager_enabled': false,
        // Explicitly allow images (1=allow) — fix for prior profile corruption
        'profile.managed_default_content_settings.images': 1,
        'profile.default_content_setting_values.images': 1,
      },
    },
  }

  const body = {
    capabilities: { alwaysMatch: capabilities },
  }

  const res = await fetch(`${baseUrl}/session`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  })

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`ChromeDriver createSession failed (${res.status}): ${text.slice(0, 300)}`)
  }

  const data = await res.json()
  const sessionId = data?.value?.sessionId || data?.sessionId
  if (!sessionId) {
    throw new Error('ChromeDriver createSession: no sessionId in response')
  }

  // Inject anti-detection scripts
  try {
    await executeScript(sessionId, `
      Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
      window.chrome = { runtime: {} };
      Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3, 4, 5] });
      Object.defineProperty(navigator, 'languages', { get: () => ['zh-CN', 'zh', 'en'] });
    `)
  } catch {
    // Non-critical — some pages load before we can inject
  }

  console.log(`[chromedriver] Session created: ${sessionId.slice(0, 8)}... (headless=${headless}, profile=${userDataDir})`)
  return sessionId
}

/** Delete/close a session — also kills orphan Chrome processes using our profile */
export async function deleteSession(sessionId: string): Promise<void> {
  try {
    await fetch(`${getChromeDriverUrl()}/session/${sessionId}`, {
      method: 'DELETE',
      signal: AbortSignal.timeout(10000),
    })
    console.log(`[chromedriver] Session closed: ${sessionId.slice(0, 8)}...`)
  } catch {
    console.warn(`[chromedriver] Session close timeout — forcing cleanup`)
  }
  // Kill any orphan Chrome processes using our user-data-dir
  await killOrphanChromeProcesses()
}

/** Kill Chrome processes that use our profile dir (prevents zombie processes) */
async function killOrphanChromeProcesses(): Promise<void> {
  const profileDir = getUserDataDir()
  try {
    const { execSync } = await import('child_process')
    // Find Chrome processes using our specific user-data-dir and kill them
    execSync(
      `pkill -f "chrome.*user-data-dir=${profileDir}" 2>/dev/null || true`,
      { timeout: 5000, stdio: 'ignore' },
    )
    // Clean up lock files so Chrome can open normally
    const { unlinkSync, existsSync } = await import('fs')
    const { join } = await import('path')
    for (const lockFile of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) {
      const p = join(profileDir, lockFile)
      if (existsSync(p)) { try { unlinkSync(p) } catch {} }
    }
  } catch {
    // Non-critical — best effort cleanup
  }
}

// ─── Navigation ───

export async function navigateTo(sessionId: string, url: string): Promise<void> {
  const timeout = getPageTimeout()
  const res = await fetch(`${getChromeDriverUrl()}/session/${sessionId}/url`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
    signal: AbortSignal.timeout(timeout + 5000),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`navigateTo failed (${res.status}): ${text.slice(0, 200)}`)
  }
}

export async function getCurrentUrl(sessionId: string): Promise<string> {
  const res = await fetch(`${getChromeDriverUrl()}/session/${sessionId}/url`, {
    signal: AbortSignal.timeout(5000),
  })
  const data = await res.json()
  return data?.value || ''
}

export async function getTitle(sessionId: string): Promise<string> {
  const res = await fetch(`${getChromeDriverUrl()}/session/${sessionId}/title`, {
    signal: AbortSignal.timeout(5000),
  })
  const data = await res.json()
  return data?.value || ''
}

// ─── Element operations ───

export async function findElement(sessionId: string, cssSelector: string): Promise<string | null> {
  const res = await fetch(`${getChromeDriverUrl()}/session/${sessionId}/element`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ using: 'css selector', value: cssSelector }),
    signal: AbortSignal.timeout(5000),
  })
  if (!res.ok) return null
  const data = await res.json()
  const el = data?.value
  if (!el) return null
  return el['element-6066-11e4-a52e-4f735466cecf'] || el.ELEMENT || Object.values(el)[0] as string || null
}

export async function findElements(sessionId: string, cssSelector: string): Promise<string[]> {
  const res = await fetch(`${getChromeDriverUrl()}/session/${sessionId}/elements`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ using: 'css selector', value: cssSelector }),
    signal: AbortSignal.timeout(5000),
  })
  if (!res.ok) return []
  const data = await res.json()
  const elements = data?.value || []
  return elements.map((el: Record<string, string>) =>
    el['element-6066-11e4-a52e-4f735466cecf'] || el.ELEMENT || Object.values(el)[0] || ''
  ).filter(Boolean) as string[]
}

export async function clickElement(sessionId: string, elementId: string): Promise<void> {
  await fetch(`${getChromeDriverUrl()}/session/${sessionId}/element/${elementId}/click`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
    signal: AbortSignal.timeout(10000),
  })
}

export async function getElementText(sessionId: string, elementId: string): Promise<string> {
  const res = await fetch(`${getChromeDriverUrl()}/session/${sessionId}/element/${elementId}/text`, {
    signal: AbortSignal.timeout(5000),
  })
  const data = await res.json()
  return data?.value || ''
}

export async function getElementAttribute(sessionId: string, elementId: string, attr: string): Promise<string> {
  const res = await fetch(`${getChromeDriverUrl()}/session/${sessionId}/element/${elementId}/attribute/${attr}`, {
    signal: AbortSignal.timeout(5000),
  })
  const data = await res.json()
  return data?.value || ''
}

// ─── JavaScript execution ───

export async function executeScript<T = unknown>(sessionId: string, script: string, args: unknown[] = [], timeoutMs: number = 30000): Promise<T> {
  const res = await fetch(`${getChromeDriverUrl()}/session/${sessionId}/execute/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ script, args }),
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`executeScript failed (${res.status}): ${text.slice(0, 200)}`)
  }
  const data = await res.json()
  return data?.value as T
}

// ─── Scrolling ───

export async function scrollDown(sessionId: string, pixels: number = 600): Promise<void> {
  await executeScript(sessionId, `window.scrollBy(0, ${pixels})`)
}

export async function scrollToBottom(sessionId: string): Promise<void> {
  await executeScript(sessionId, `window.scrollTo(0, document.body.scrollHeight)`)
}

// ─── Waiting ───

export function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

export async function waitForElement(
  sessionId: string,
  cssSelector: string,
  timeoutMs: number = 10000,
): Promise<string | null> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const el = await findElement(sessionId, cssSelector)
    if (el) return el
    await sleep(500)
  }
  return null
}

/** Click element by CSS selector (find + click). Returns true if clicked. */
export async function clickSelector(sessionId: string, cssSelector: string, timeoutMs: number = 5000): Promise<boolean> {
  const el = await waitForElement(sessionId, cssSelector, timeoutMs)
  if (!el) return false
  try {
    await clickElement(sessionId, el)
    return true
  } catch {
    return false
  }
}

// ─── Page source ───

export async function getPageSource(sessionId: string): Promise<string> {
  const res = await fetch(`${getChromeDriverUrl()}/session/${sessionId}/source`, {
    signal: AbortSignal.timeout(10000),
  })
  const data = await res.json()
  return data?.value || ''
}

// ─── Login state detection ───

/**
 * Check login state for a specific platform.
 * Examines DOM for login walls, prompts, and logged-in indicators.
 */
export async function checkLoginState(
  sessionId: string,
  platform: BrowserPlatform,
): Promise<LoginCheckResult> {
  const patterns = LOGIN_PATTERNS[platform]
  if (!patterns) return { loggedIn: true }

  // 1. Check for login wall selectors — must be visible and prominent
  for (const sel of patterns.loginSelectors) {
    const el = await findElement(sessionId, sel)
    if (el) {
      // Check if the element is actually visible and takes significant space
      const isVisible = await executeScript<boolean>(sessionId, `
        const el = document.querySelector('${sel.replace(/'/g, "\\'")}');
        if (!el) return false;
        const rect = el.getBoundingClientRect();
        const style = window.getComputedStyle(el);
        // Must be visible, not tiny, and not hidden
        return rect.width > 100 && rect.height > 50
          && style.display !== 'none'
          && style.visibility !== 'hidden'
          && style.opacity !== '0';
      `)
      if (isVisible) {
        return { loggedIn: false, reason: `Login wall detected: ${sel}` }
      }
    }
  }

  // 2. Check page text for login prompts
  const bodyText = await executeScript<string>(sessionId, `
    return document.body ? document.body.innerText.slice(0, 5000) : '';
  `)
  for (const pattern of patterns.loginTextPatterns) {
    if (bodyText.includes(pattern)) {
      // Check if this is a prominent login prompt (not just a small login link)
      const isProminent = await executeScript<boolean>(sessionId, `
        const els = document.querySelectorAll('*');
        for (const el of els) {
          const text = el.textContent || '';
          if (text.includes('${pattern}') && el.offsetHeight > 30) {
            const rect = el.getBoundingClientRect();
            if (rect.width > 200 || el.tagName === 'BUTTON' || el.tagName === 'H1' || el.tagName === 'H2') {
              return true;
            }
          }
        }
        return false;
      `)
      if (isProminent) {
        return { loggedIn: false, reason: `Login prompt detected: "${pattern}"` }
      }
    }
  }

  // 3. Check for logged-in indicators
  let username: string | undefined
  for (const sel of patterns.loggedInSelectors) {
    const el = await findElement(sessionId, sel)
    if (el) {
      const text = await getElementText(sessionId, el)
      if (text && text.trim()) {
        username = text.trim().slice(0, 30)
        break
      }
    }
  }

  return { loggedIn: true, username }
}

/**
 * Wait for page to stabilize (network idle approximation).
 * Waits until document.readyState is 'complete' and no major DOM changes.
 */
export async function waitForPageStable(sessionId: string, maxWaitMs: number = 8000): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < maxWaitMs) {
    const ready = await executeScript<string>(sessionId, `return document.readyState`)
    if (ready === 'complete') {
      // Additional wait for JS rendering
      await sleep(1500)
      return
    }
    await sleep(500)
  }
}
