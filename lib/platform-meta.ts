/**
 * Shared platform display metadata — single source of truth for all UI components.
 * Covers all 14 platforms defined in lib/ingestion/types.ts.
 */

/** Full display name (e.g. "YouTube", "京东", "小红书") */
export const PLATFORM_NAMES: Record<string, string> = {
  youtube: 'YouTube',
  discord: 'Discord',
  amazon: 'Amazon',
  jd: '京东',
  xiaohongshu: '小红书',
  tmall: '天猫',
  x: 'X',
  reddit: 'Reddit',
  tiktok: 'TikTok',
  instagram: 'Instagram',
  facebook: 'Facebook',
  taobao: '淘宝',
  douyin: '抖音',
  bilibili: 'Bilibili',
}

/** Short label for compact UI (badges, bottom bar) */
export const PLATFORM_LABELS: Record<string, string> = {
  youtube: 'YT',
  discord: 'DC',
  amazon: 'AMZ',
  jd: 'JD',
  xiaohongshu: 'XHS',
  tmall: 'TM',
  x: 'X',
  reddit: 'RDT',
  tiktok: 'TT',
  instagram: 'IG',
  facebook: 'FB',
  taobao: 'TB',
  douyin: 'DY',
  bilibili: 'BL',
}

/** Brand color for platform badges */
export const PLATFORM_COLORS: Record<string, string> = {
  youtube: '#ff4444',
  discord: '#5865f2',
  amazon: '#ff9900',
  jd: '#e2231a',
  xiaohongshu: '#fe2c55',
  tmall: '#ff5000',
  x: '#1da1f2',
  reddit: '#ff4500',
  tiktok: '#010101',
  instagram: '#e1306c',
  facebook: '#1877f2',
  taobao: '#ff5000',
  douyin: '#010101',
  bilibili: '#00a1d6',
}
