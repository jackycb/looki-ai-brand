/**
 * Browser scraping types — shared across all ChromeDriver-based adapters.
 */

export type BrowserPlatform = 'jd' | 'tmall' | 'xiaohongshu' | 'amazon'

/** Result of a login state check */
export interface LoginCheckResult {
  loggedIn: boolean
  /** If not logged in, reason for detection */
  reason?: string
  /** Username/nickname if detected while logged in */
  username?: string
}

/** Scrape result with metadata */
export interface ScrapeResult<T> {
  items: T[]
  /** Whether login is required to continue */
  loginRequired: boolean
  /** Login detection reason */
  loginReason?: string
  /** Total items found before dedup */
  totalRaw: number
  /** Pages successfully scraped */
  pagesScraped: number
}

/** Common login detection patterns per platform */
export const LOGIN_PATTERNS: Record<BrowserPlatform, {
  /** CSS selectors that indicate a login wall */
  loginSelectors: string[]
  /** Text patterns in page that indicate login required */
  loginTextPatterns: string[]
  /** CSS selectors that indicate user is logged in */
  loggedInSelectors: string[]
}> = {
  jd: {
    loginSelectors: [
      '.login-form', '#loginForm',
      '.modal-login', '.login-tab-r',
      'iframe[src*="passport.jd.com"]',
    ],
    loginTextPatterns: [
      '请登录', '扫码登录', '账号登录', '手机号登录',
      '登录后查看', '请先登录',
    ],
    loggedInSelectors: [
      '.nickname', '#loginbar .nickname',
      '.user-name', '.login-info .name',
    ],
  },
  tmall: {
    loginSelectors: [
      '#login-form', '.login-panel',
      'iframe[src*="login.taobao.com"]',
      '.baxia-dialog', '.nc-container',  // anti-bot slider
    ],
    loginTextPatterns: [
      '请登录', '扫码登录', '密码登录', '手机号登录',
      '登录淘宝', '安全验证', '滑块验证',
    ],
    loggedInSelectors: [
      '.site-nav-login-info .site-nav-user',
      '.member-nick', '.tb-login-info .nick',
    ],
  },
  xiaohongshu: {
    loginSelectors: [
      '.login-modal', '[class*="loginModal"]', '[class*="LoginModal"]',
      '.close-button + .login',
    ],
    loginTextPatterns: [
      '登录小红书', '扫码登录',
      '请登录后查看', '登录即可查看',
    ],
    loggedInSelectors: [
      '.user-info .name', '.user-nickname',
      '[class*="userInfo"]', '[class*="userName"]',
    ],
  },
  amazon: {
    loginSelectors: [
      '#ap_email', '#signInSubmit', '.a-box-inner form[name="signIn"]',
    ],
    loginTextPatterns: [
      'Sign in', 'Sign-In', 'Enter your email',
    ],
    loggedInSelectors: [
      '#nav-link-accountList .nav-line-1',
    ],
  },
}
