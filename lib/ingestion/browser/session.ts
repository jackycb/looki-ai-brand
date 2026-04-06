/**
 * Browser session manager — manages ChromeDriver session lifecycle.
 *
 * Key responsibilities:
 *   1. Check ChromeDriver availability (cached 60s)
 *   2. Create sessions with persistent user-data-dir
 *   3. Run scraping callbacks with automatic cleanup
 *   4. Login state detection and reporting
 *   5. Prevent concurrent sessions (Chrome profile lock)
 *
 * The same user-data-dir is shared across all platforms to preserve
 * login cookies. This means only ONE browser session at a time.
 */

import {
  isChromeDriverAvailable,
  createSession,
  deleteSession,
  navigateTo,
  getCurrentUrl,
  sleep,
  executeScript,
  scrollDown,
  scrollToBottom,
  waitForElement,
  clickSelector,
  findElement,
  findElements,
  clickElement,
  getElementText,
  getElementAttribute,
  getPageSource,
  getPageTimeout,
  checkLoginState,
  waitForPageStable,
  isHeadless,
  getUserDataDir,
} from './chromedriver'

// Re-export everything adapters need
export {
  navigateTo,
  getCurrentUrl,
  sleep,
  executeScript,
  scrollDown,
  scrollToBottom,
  waitForElement,
  clickSelector,
  findElement,
  findElements,
  clickElement,
  getElementText,
  getElementAttribute,
  getPageSource,
  getPageTimeout,
  checkLoginState,
  waitForPageStable,
  isHeadless,
  getUserDataDir,
}

/** Cache the availability check for 60 seconds */
let availableCache: { result: boolean; at: number } | null = null

export async function isBrowserAvailable(): Promise<boolean> {
  if (availableCache && Date.now() - availableCache.at < 60000) {
    return availableCache.result
  }
  const result = await isChromeDriverAvailable()
  availableCache = { result, at: Date.now() }
  return result
}

/** Track active session to prevent concurrent profile access */
let activeSessionId: string | null = null
let activeSessionLabel: string | null = null

/**
 * Run a callback with a managed browser session.
 * Session is automatically created and cleaned up.
 * Returns null if ChromeDriver is not available.
 *
 * Only one session at a time — Chrome user-data-dir is locked per profile.
 */
export async function withBrowserSession<T>(
  label: string,
  callback: (sessionId: string) => Promise<T>,
): Promise<T | null> {
  const available = await isBrowserAvailable()
  if (!available) {
    console.warn(`[${label}] ChromeDriver not available — skipping browser scrape`)
    return null
  }

  if (activeSessionId) {
    console.warn(`[${label}] Another session is active (${activeSessionLabel}) — waiting...`)
    // Wait up to 60s for the other session to finish
    const start = Date.now()
    while (activeSessionId && Date.now() - start < 60000) {
      await sleep(2000)
    }
    if (activeSessionId) {
      console.warn(`[${label}] Timeout waiting for session ${activeSessionLabel} — forcing cleanup`)
      try { await deleteSession(activeSessionId) } catch {}
      activeSessionId = null
      activeSessionLabel = null
    }
  }

  let sessionId: string | null = null
  try {
    sessionId = await createSession()
    activeSessionId = sessionId
    activeSessionLabel = label
    const result = await callback(sessionId)
    return result
  } catch (err) {
    console.error(`[${label}] Browser session error:`, err instanceof Error ? err.message : err)
    return null
  } finally {
    if (sessionId) {
      try { await deleteSession(sessionId) } catch {}
    }
    if (activeSessionId === sessionId) {
      activeSessionId = null
      activeSessionLabel = null
    }
  }
}
