/**
 * Browser Login Helper — Opens a non-headless Chrome for manual login.
 *
 * Usage:
 *   npx tsx scripts/browser-login.ts              # login to all platforms
 *   npx tsx scripts/browser-login.ts --platform jd # login to JD only
 *   npx tsx scripts/browser-login.ts --platform tmall
 *   npx tsx scripts/browser-login.ts --platform xhs
 *
 * Prerequisites:
 *   1. ChromeDriver running: chromedriver --port=9515
 *   2. Set CHROME_HEADLESS=false in .env.local
 *   3. Set CHROME_USER_DATA_DIR=./data/browser/profile in .env.local
 *
 * After running this script:
 *   1. A Chrome window will open for each platform
 *   2. Manually log in (scan QR code, enter credentials, etc.)
 *   3. Press Enter in the terminal when done
 *   4. Cookies are saved to CHROME_USER_DATA_DIR
 *   5. Future scraping sessions will reuse these cookies
 */

import { loadEnvConfig } from '@next/env'
loadEnvConfig(process.cwd())

// Force non-headless for login
process.env.CHROME_HEADLESS = 'false'

import { createInterface } from 'readline'
import {
  isChromeDriverAvailable,
  createSession,
  deleteSession,
  navigateTo,
  sleep,
  checkLoginState,
  getUserDataDir,
  getPageSource,
  executeScript,
} from '../lib/ingestion/browser/chromedriver'
import type { BrowserPlatform } from '../lib/ingestion/browser/types'

const PLATFORM_LOGIN_URLS: Record<BrowserPlatform, { name: string; loginUrl: string; checkUrl: string }> = {
  jd: {
    name: '京东 (JD.com)',
    loginUrl: 'https://passport.jd.com/new/login.aspx',
    checkUrl: 'https://www.jd.com/',
  },
  tmall: {
    name: '天猫/淘宝 (Tmall/Taobao)',
    loginUrl: 'https://login.taobao.com/member/login.jhtml?redirectURL=https://www.tmall.com/',
    checkUrl: 'https://www.tmall.com/',
  },
  xiaohongshu: {
    name: '小红书 (Xiaohongshu)',
    loginUrl: 'https://www.xiaohongshu.com/',
    checkUrl: 'https://www.xiaohongshu.com/',
  },
  amazon: {
    name: 'Amazon',
    loginUrl: 'https://www.amazon.com/ap/signin?openid.pape.max_auth_age=0&openid.return_to=https%3A%2F%2Fwww.amazon.com%2F',
    checkUrl: 'https://www.amazon.com/',
  },
}

function waitForEnter(prompt: string): Promise<void> {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  return new Promise(resolve => {
    rl.question(prompt, () => {
      rl.close()
      resolve()
    })
  })
}

async function loginPlatform(platform: BrowserPlatform): Promise<boolean> {
  const info = PLATFORM_LOGIN_URLS[platform]
  console.log(`\n${'═'.repeat(50)}`)
  console.log(`  ${info.name}`)
  console.log(`${'═'.repeat(50)}`)

  let sessionId: string | null = null
  try {
    sessionId = await createSession()
  } catch (err) {
    console.error(`  ✗ Failed to create browser session:`, err instanceof Error ? err.message : err)
    console.error(`  → Make sure ChromeDriver is running: chromedriver --port=9515`)
    console.error(`  → Try killing old Chrome: pkill -f "chrome.*user-data-dir"`)
    return false
  }

  try {
    // For XHS: open blank page first, then let user navigate manually
    // XHS has aggressive anti-bot that can crash Chrome when navigated programmatically
    if (platform === 'xiaohongshu') {
      console.log(`  Opening blank page (XHS anti-bot workaround)...`)
      try {
        await navigateTo(sessionId, 'about:blank')
        await sleep(1000)
        // Show a helper page with the URL
        await executeScript(sessionId, `
          document.title = '小红书登录 - 请在地址栏输入网址';
          document.body.innerHTML = '<div style="font-family:sans-serif;padding:60px;text-align:center;background:#fff5f5;min-height:100vh">'
            + '<h1 style="color:#ff2442;font-size:32px">小红书登录</h1>'
            + '<p style="font-size:20px;margin:30px 0">请在上方地址栏输入以下网址：</p>'
            + '<code style="font-size:18px;background:#fff;padding:12px 24px;border:2px solid #ff2442;border-radius:8px;display:inline-block;user-select:all">${info.loginUrl}</code>'
            + '<p style="font-size:16px;color:#666;margin-top:30px">输入网址后登录，完成后回到终端按 Enter</p>'
            + '</div>';
        `)
      } catch (err) {
        console.warn(`  ⚠ Could not open blank page:`, err instanceof Error ? err.message : '')
      }
    } else {
      // Other platforms: navigate directly
      console.log(`  Opening: ${info.loginUrl}`)
      try {
        await navigateTo(sessionId, info.loginUrl)
      } catch (err) {
        console.warn(`  ⚠ Navigation error:`, err instanceof Error ? err.message : '')
        console.warn(`  → Try navigating manually in the Chrome window.`)
      }

      await sleep(3000)

      // Check if already logged in (non-critical)
      try {
        const loginCheck = await checkLoginState(sessionId, platform)
        if (loginCheck.loggedIn && loginCheck.username) {
          console.log(`  ✓ Already logged in as: ${loginCheck.username}`)
        } else if (loginCheck.loggedIn) {
          console.log(`  ? May already be logged in (no username detected)`)
        } else {
          console.log(`  ✗ Not logged in: ${loginCheck.reason || 'unknown'}`)
        }
      } catch {
        console.log(`  ? Could not detect login state (this is OK)`)
      }
    }

    // ═══ ALWAYS wait for user — browser NEVER closes until Enter ═══
    console.log(`\n  ╔════════════════════════════════════════════════════╗`)
    console.log(`  ║  Chrome 已打开 — 请手动登录                         ║`)
    if (platform === 'xiaohongshu') {
      console.log(`  ║  在地址栏输入: ${info.loginUrl.padEnd(30)}  ║`)
    }
    console.log(`  ║  完成后回到这里按 Enter                             ║`)
    console.log(`  ╚════════════════════════════════════════════════════╝`)

    await waitForEnter(`\n  登录完成后按 Enter... `)

    // Verify login (non-critical)
    let success = false
    try {
      await navigateTo(sessionId, info.checkUrl)
      await sleep(3000)
      const postCheck = await checkLoginState(sessionId, platform)
      if (postCheck.loggedIn) {
        console.log(`  ✓ Login successful${postCheck.username ? ` (${postCheck.username})` : ''}`)
        success = true
      } else {
        console.log(`  ✗ Login verification failed: ${postCheck.reason}`)
      }
    } catch {
      console.log(`  ? Could not verify login (cookies may still be saved)`)
    }
    console.log(`  ✓ Cookies saved to: ${getUserDataDir()}`)
    return success
  } finally {
    // Only close browser AFTER user presses Enter (already happened above)
    if (sessionId) {
      await deleteSession(sessionId)
    }
  }
}

async function main() {
  const args = process.argv.slice(2)
  const platformArg = args.includes('--platform')
    ? args[args.indexOf('--platform') + 1]
    : undefined

  console.log('\n╔══════════════════════════════════════════════╗')
  console.log('║   Looki — Browser Login Helper               ║')
  console.log('╚══════════════════════════════════════════════╝')
  console.log(`\n  Profile dir: ${getUserDataDir()}`)
  console.log(`  Headless:    false (forced for login)\n`)

  // Check ChromeDriver
  const available = await isChromeDriverAvailable()
  if (!available) {
    console.error('  ✗ ChromeDriver not running!')
    console.error('  → Start it: chromedriver --port=9515')
    console.error('  → Or set CHROMEDRIVER_URL in .env.local\n')
    process.exit(1)
  }
  console.log('  ✓ ChromeDriver connected\n')

  // Alias mapping for convenience
  const platformAliases: Record<string, BrowserPlatform> = {
    xhs: 'xiaohongshu',
    redbook: 'xiaohongshu',
    taobao: 'tmall',
  }
  const resolvedPlatform = platformArg
    ? (platformAliases[platformArg] || platformArg as BrowserPlatform)
    : undefined

  const platforms: BrowserPlatform[] = resolvedPlatform
    ? [resolvedPlatform]
    : ['jd', 'tmall', 'xiaohongshu']

  const results: Record<string, boolean> = {}

  for (const platform of platforms) {
    if (!PLATFORM_LOGIN_URLS[platform]) {
      console.warn(`  Unknown platform: ${platform}`)
      continue
    }
    results[platform] = await loginPlatform(platform)
    // Small delay between platforms to let Chrome settle
    if (platforms.indexOf(platform) < platforms.length - 1) {
      await sleep(1000)
    }
  }

  console.log(`\n${'═'.repeat(50)}`)
  console.log('  Summary:')
  for (const [p, ok] of Object.entries(results)) {
    console.log(`    ${ok ? '✓' : '✗'} ${PLATFORM_LOGIN_URLS[p as BrowserPlatform]?.name || p}`)
  }
  console.log(`${'═'.repeat(50)}`)
  console.log(`\n  Profile saved: ${getUserDataDir()}`)
  console.log('  Next: Set CHROME_HEADLESS=true and run the scraper.\n')
}

main().catch(console.error)
