'use client'

import { useEffect, useState, useCallback } from 'react'
import { motion } from 'framer-motion'
import { TopHeader } from './TopHeader'
import { ScreenRotator } from './ScreenRotator'
import type { ScreenId } from './ScreenRotator'
import { GlobalMapScreen } from './screens/GlobalMapScreen'
import { ReviewsScreen } from './screens/ReviewsScreen'
import { BottomInfoBar } from './BottomInfoBar'
import type { WallData, RegionSummary, FeedItem, TopIssue, PositiveTheme, NegativeInsight, Platform, QuoteSnippet } from '@/lib/ingestion/types'
import { PLATFORM_REGION } from '@/lib/ingestion/types'
import { PLATFORM_NAMES, PLATFORM_LABELS } from '@/lib/platform-meta'
import type { ReviewItem } from './ReviewCard'
import type { IssueItem } from './IssueCard'

const POLL_INTERVAL = 10 * 60 * 1000

const EMPTY_REGION_SUMMARY: RegionSummary = {
  region: 'overseas',
  bullets: [],
  topIssues: [],
  quoteSnippets: [],
  overallSentiment: 'neutral',
  totalItems: 0,
  positiveRatio: 0,
}

const EMPTY: WallData = {
  feeds: [],
  regionFeeds: { overseas: [], china: [] },
  regionSummaries: {
    overseas: { ...EMPTY_REGION_SUMMARY, region: 'overseas' },
    china: { ...EMPTY_REGION_SUMMARY, region: 'china' },
  },
  platformSummaries: [],
  geoPoints: [],
  topIssues: [],
  kpis: [],
  positiveThemes: [],
  negativeInsights: [],
  ticker: [],
  sourceStatus: [],
  dataMode: 'sample',
  lastFetchedAt: null,
}

const platformNames = PLATFORM_NAMES
const platformLabels = PLATFORM_LABELS

/** Issue category English descriptions for overseas Top3 Negative */
const issueEN: Record<string, string> = {
  'connectivity': 'Bluetooth pairing drops frequently, affecting first-use experience',
  'hardware / magnet': 'Magnet too weak, device falls off during movement',
  'app performance': 'App lags on export and recording playback feels sluggish',
  'battery life': 'Battery drains faster than expected during active recording',
  'audio quality': 'Background noise in recordings, voice recognition needs work',
  'privacy concerns': 'Users want clearer data handling and local-first storage',
  'software bugs': 'Occasional crashes and sync failures reported',
  'device dropping': 'Device falls off during walks or exercise, clip not secure enough',
  'app crashes': 'App freezes or crashes during recording export or sync',
}

/** Issue fix suggestions for overseas */
const issueFixEN: Record<string, string> = {
  'connectivity': 'Implement BLE retry with exponential backoff; add connection status indicator',
  'hardware / magnet': 'Increase magnet strength 40%; add silicone grip sleeve accessory',
  'app performance': 'Profile and optimize export pipeline; add progress indicator',
  'battery life': 'Optimize power management; add low-power recording mode',
  'audio quality': 'Upgrade noise cancellation; improve on-device speech model',
  'privacy concerns': 'Add clear privacy dashboard; default to local-only storage',
  'software bugs': 'Increase test coverage; implement crash reporting and fast patches',
  'device dropping': 'Redesign clip mechanism; offer lanyard and shirt-clip accessories',
  'app crashes': 'Fix memory leaks in export flow; add auto-save on crash recovery',
}

/** Issue category English → Chinese mapping */
const issueCN: Record<string, { title: string; desc: string; fix: string }> = {
  'connectivity': { title: '连接问题', desc: '用户反馈蓝牙连接不稳定，影响首次使用体验', fix: '优化蓝牙连接流程，增加自动重连机制' },
  'hardware / magnet': { title: '磁吸/硬件问题', desc: '磁吸力度不足，运动时容易脱落', fix: '提升磁铁吸力40%，增加防脱设计' },
  'app performance': { title: 'App性能问题', desc: '应用卡顿、导出慢，影响日常使用', fix: '优化录制导出流程，提升App响应速度' },
  'battery life': { title: '续航问题', desc: '电池续航未达预期，充电速度偏慢', fix: '优化功耗管理，提升待机时长' },
  'privacy concerns': { title: '隐私安全', desc: '用户对数据存储和隐私保护有疑虑', fix: '增加隐私设置说明，强化本地存储方案' },
  'audio quality': { title: '音频质量', desc: '录音噪音较大，语音识别准确率需提升', fix: '升级降噪算法，优化语音识别模型' },
  'software bugs': { title: '软件Bug', desc: '应用偶现崩溃或功能异常', fix: '加强测试覆盖，建立问题快速响应机制' },
  // Mined from positive/neutral reviews mentioning improvement wishes
  'ai-generation-speed': { title: 'AI生成速度慢', desc: '多位用户反馈漫画/视频生成速度偏慢，等待时间较长', fix: '优化AI渲染流水线，增加服务端加速能力' },
  'feature-requests': { title: '功能期待', desc: '用户期待更多AI功能、鸿蒙App、车载支架等配件', fix: '建立用户需求投票通道，优先开发高票功能' },
  'accessory-options': { title: '配件不足', desc: '用户希望有夹子、硅胶保护套、车载支架等更多佩戴方式', fix: '推出官方配件套装，开放第三方配件生态' },
  'night-quality': { title: '夜间效果差', desc: '夜间或暗光环境下拍摄质量明显下降', fix: '优化低光算法，提升夜间画面降噪能力' },
  'search-incomplete': { title: '搜索功能待完善', desc: '搜索功能尚不完善，查找历史记录不够方便', fix: '完善全文搜索索引，支持按时间/地点/人物检索' },
}

/** Mine additional issues from China feeds by keyword matching */
const cnIssueKeywords: Array<{ key: string; keywords: string[] }> = [
  { key: 'ai-generation-speed', keywords: ['慢', '生成速度', '等待', '渲染'] },
  { key: 'feature-requests', keywords: ['希望', '期待', '建议', '能出', '能有', '鸿蒙'] },
  { key: 'accessory-options', keywords: ['夹子', '硅胶', '支架', '配件', '保护套'] },
  { key: 'night-quality', keywords: ['夜间', '暗光', '夜拍', '晚上效果'] },
  { key: 'search-incomplete', keywords: ['搜索', '查找', '检索'] },
]

function mineChinaIssues(feeds: FeedItem[]): TopIssue[] {
  const mined: TopIssue[] = []
  for (const rule of cnIssueKeywords) {
    const matching = feeds.filter(f => {
      const text = (f.summary || '') + (f.title || '')
      return rule.keywords.some(kw => text.includes(kw))
    })
    if (matching.length >= 2) {
      const platforms = [...new Set(matching.map(f => f.platform))] as Platform[]
      mined.push({
        rank: 0,
        issue: rule.key,
        count: matching.length,
        platforms,
        severity: matching.length >= 6 ? 'P0' : matching.length >= 3 ? 'P1' : 'P2',
      })
    }
  }
  return mined.sort((a, b) => b.count - a.count)
}

/** Mine additional issues from overseas feeds by keyword matching */
const osIssueKeywords: Array<{ key: string; keywords: string[] }> = [
  { key: 'battery life', keywords: ['battery', 'charge', 'drain', 'dies'] },
  { key: 'privacy concerns', keywords: ['privacy', 'data', 'tracking', 'creepy'] },
  { key: 'device dropping', keywords: ['drop', 'fall', 'fell off', 'lost'] },
  { key: 'app crashes', keywords: ['crash', 'freeze', 'stuck', 'bug'] },
]

function mineOverseasIssues(feeds: FeedItem[]): TopIssue[] {
  const mined: TopIssue[] = []
  for (const rule of osIssueKeywords) {
    const matching = feeds.filter(f => {
      const text = ((f.summary || '') + (f.title || '')).toLowerCase()
      return rule.keywords.some(kw => text.includes(kw))
    })
    if (matching.length >= 2) {
      const platforms = [...new Set(matching.map(f => f.platform))] as Platform[]
      mined.push({
        rank: 0, issue: rule.key, count: matching.length, platforms,
        severity: matching.length >= 6 ? 'P0' : matching.length >= 3 ? 'P1' : 'P2',
      })
    }
  }
  return mined.sort((a, b) => b.count - a.count)
}

/** Positive theme English → Chinese mapping */
const themeCN: Record<string, string> = {
  'lightweight form factor': '轻便佩戴',
  'memory assistant utility': '记忆助手功能',
  'privacy-first approach': '隐私保护',
  'battery life': '续航表现',
  'build quality': '做工品质',
  'notion integration': 'Notion集成',
}

/** Convert FeedItems to ReviewItems — prioritize quoteSnippets, then fill with feeds round-robin */
function feedsToReviews(feeds: FeedItem[], snippets?: QuoteSnippet[]): ReviewItem[] {
  const MAX_ITEMS = 20
  const result: ReviewItem[] = []
  const usedTexts = new Set<string>()

  // Priority 1: quoteSnippets (curated by LLM analysis, only with verified attribution)
  if (snippets && snippets.length > 0) {
    for (const s of snippets) {
      if (result.length >= MAX_ITEMS) break
      const text = s.text?.trim()
      if (!text || text.length < 5) continue
      if (!s.platform) continue // skip snippets without verified source
      const key = text.slice(0, 60)
      if (usedTexts.has(key)) continue
      usedTexts.add(key)
      result.push({
        id: `snippet-${result.length}-${s.platform}`,
        text,
        source: platformNames[s.platform] || s.platform,
        sentiment: 'neutral',
        author: undefined,
        date: s.publishedAt,
      })
    }
  }

  // Priority 2: fill remaining slots with feeds, interleaved round-robin by platform
  if (result.length < MAX_ITEMS) {
    const filtered = feeds
      .filter(f => {
        const text = (f.summary || f.title)?.trim()
        if (!text || text.length < 5) return false
        return !usedTexts.has(text.slice(0, 60))
      })
      .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())

    const byPlatform: Record<string, FeedItem[]> = {}
    for (const f of filtered) {
      if (!byPlatform[f.platform]) byPlatform[f.platform] = []
      byPlatform[f.platform].push(f)
    }

    const platforms = Object.keys(byPlatform)
    const indices: Record<string, number> = {}
    for (const p of platforms) indices[p] = 0

    while (result.length < MAX_ITEMS) {
      let added = false
      for (const p of platforms) {
        if (indices[p] < byPlatform[p].length && result.length < MAX_ITEMS) {
          const f = byPlatform[p][indices[p]]
          indices[p]++
          result.push({
            id: f.id,
            text: f.summary || f.title,
            source: platformNames[f.platform] || f.platform,
            sentiment: f.sentiment,
            author: f.author,
            date: f.publishedAt,
          })
          added = true
        }
      }
      if (!added) break
    }
  }

  return result
}

/** Build Top Issues — separate problem description and improvement suggestion */
function issuesToCards(issues: TopIssue[], negInsights: NegativeInsight[], region: 'overseas' | 'china'): IssueItem[] {
  const isCN = region === 'china'
  return issues.slice(0, 5).map((issue, idx) => {
    const insight = negInsights.find(ni =>
      ni.issue.toLowerCase().includes(issue.issue.toLowerCase()) ||
      issue.issue.toLowerCase().includes(ni.issue.toLowerCase())
    )

    // For China: use Chinese translation table; for overseas: use English tables
    const key = issue.issue.toLowerCase()
    const cnEntry = isCN ? issueCN[key] : undefined
    const titleText = cnEntry?.title || issue.issue

    const platformList = issue.platforms.map(p => platformNames[p] || p).join('、')
    let description = cnEntry?.desc
      || issueEN[key]
      || (isCN ? `来自 ${platformList} 的用户反馈` : `Reported across ${platformList}`)
    let suggestion: string | undefined = cnEntry?.fix || issueFixEN[key]

    if (!cnEntry && !issueFixEN[key] && insight) {
      if (insight.summary) description = insight.summary
      const fixes: string[] = []
      if (insight.suggestedFixProduct) fixes.push(insight.suggestedFixProduct)
      if (insight.suggestedFixUx) fixes.push(insight.suggestedFixUx)
      if (insight.suggestedFixMessage) fixes.push(insight.suggestedFixMessage)
      if (fixes.length > 0) suggestion = fixes.join(isCN ? '；' : '; ')
    }

    return {
      id: `issue-${region}-${idx}-${issue.issue}`,
      title: titleText,
      description,
      suggestion,
      priority: issue.severity,
      mentionCount: issue.count,
      platforms: issue.platforms.map(p => platformLabels[p] || p),
    }
  })
}

/** Extract Top 3 positive summaries from region data */
function getPositiveTop3(feeds: FeedItem[], themes: PositiveTheme[], summary: RegionSummary, region: 'overseas' | 'china'): string[] {
  const isCN = region === 'china'

  // Use region summary bullets if available (LLM-generated, already Chinese for China)
  const positiveBullets = summary.bullets.filter(b => !b.includes('No data'))
  if (positiveBullets.length >= 3) return positiveBullets.slice(0, 3)

  // Fall back to positive themes
  if (themes.length > 0) {
    return themes.slice(0, 3).map(t => {
      const name = isCN ? (themeCN[t.theme.toLowerCase()] || t.theme) : t.theme
      return `${name} — ${t.representativeQuote.slice(0, 60)}`
    })
  }

  // Fall back to top positive reviews
  const posFeeds = feeds
    .filter(f => f.sentiment === 'positive' && (f.summary || f.title))
    .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
    .slice(0, 3)
  return posFeeds.map(f => (f.summary || f.title).slice(0, 80))
}

/** Extract Top 3 negative summaries — unified format: "Title — description" */
function getNegativeTop3(feeds: FeedItem[], negInsights: NegativeInsight[], summary: RegionSummary, region: 'overseas' | 'china'): string[] {
  const isCN = region === 'china'
  const results: string[] = []

  // From negative insights
  for (const ni of negInsights) {
    if (results.length >= 3) break
    const cn = issueCN[ni.issue.toLowerCase()]
    if (isCN && cn) {
      results.push(`${cn.title} — ${cn.desc}`)
    } else {
      const desc = issueEN[ni.issue.toLowerCase()] || `${ni.sourceCount} reports affecting user experience`
      results.push(`${ni.issue} — ${desc}`)
    }
  }

  // From region summary topIssues (dedup)
  for (const i of (summary.topIssues || [])) {
    if (results.length >= 3) break
    const cn = issueCN[i.issue.toLowerCase()]
    const title = (isCN && cn) ? cn.title : i.issue
    if (results.some(r => r.startsWith(title))) continue
    if (isCN && cn) {
      results.push(`${cn.title} — ${cn.desc}`)
    } else {
      results.push(`${i.issue} — ${i.count} mentions, severity ${i.severity}`)
    }
  }

  // Supplement from mined CN issues if still < 3
  if (isCN && results.length < 3) {
    const mined = mineChinaIssues(feeds)
    for (const mi of mined) {
      if (results.length >= 3) break
      const cn = issueCN[mi.issue.toLowerCase()]
      if (cn) {
        const title = cn.title
        if (results.some(r => r.startsWith(title))) continue
        results.push(`${title} — ${cn.desc}`)
      }
    }
  }

  // Final fallback: negative reviews
  if (results.length < 3) {
    const negFeeds = feeds
      .filter(f => f.sentiment === 'negative' && (f.summary || f.title))
      .slice(0, 3 - results.length)
    for (const f of negFeeds) {
      results.push((f.summary || f.title).slice(0, 80))
    }
  }

  return results.slice(0, 3)
}

/** Compute KPI data for a region */
function computeKpis(feeds: FeedItem[]) {
  const total = feeds.length
  const pos = feeds.filter(f => f.sentiment === 'positive').length
  const neg = feeds.filter(f => f.sentiment === 'negative').length
  const pct = (n: number) => (total > 0 ? Math.round((n / total) * 100) : 0)
  return {
    mentions24h: total.toLocaleString(),
    positiveRatio: `${pct(pos)}%`,
    negativeRatio: `${pct(neg)}%`,
  }
}

export function LookiWallPage() {
  const [data, setData] = useState<WallData>(EMPTY)
  const [loaded, setLoaded] = useState(false)

  const fetchData = useCallback(async () => {
    try {
      const res = await fetch('/api/wall-data')
      if (res.ok) setData(await res.json())
    } catch { /* keep current */ }
    finally { setLoaded(true) }
  }, [])

  useEffect(() => {
    fetchData()
    const id = setInterval(fetchData, POLL_INTERVAL)
    return () => clearInterval(id)
  }, [fetchData])

  // Derive region data — strictly separated by platform region
  const regionFeeds = data.regionFeeds || EMPTY.regionFeeds
  const regionSummaries = data.regionSummaries || EMPTY.regionSummaries
  const allIssues = data.topIssues || []
  const negInsights = data.negativeInsights || []
  const posThemes = data.positiveThemes || []

  // Strictly split issues by platform region — no fallback mixing
  const overseasPlatforms = new Set(Object.entries(PLATFORM_REGION).filter(([, r]) => r === 'overseas').map(([p]) => p))
  const chinaPlatforms = new Set(Object.entries(PLATFORM_REGION).filter(([, r]) => r === 'china').map(([p]) => p))

  const overseasIssuesBase = allIssues.filter(i => i.platforms.some(p => overseasPlatforms.has(p)))
  const minedOverseas = mineOverseasIssues(regionFeeds.overseas || [])
  const existingOsKeys = new Set(overseasIssuesBase.map(i => i.issue.toLowerCase()))
  const overseasIssues = [...overseasIssuesBase, ...minedOverseas.filter(i => !existingOsKeys.has(i.issue.toLowerCase()))].slice(0, 5)
  const chinaIssuesBase = allIssues.filter(i => i.platforms.some(p => chinaPlatforms.has(p)))
  // Supplement with mined issues from China feed text (positive/neutral reviews mentioning complaints)
  const minedIssues = mineChinaIssues(regionFeeds.china || [])
  const existingKeys = new Set(chinaIssuesBase.map(i => i.issue.toLowerCase()))
  const supplemental = minedIssues.filter(i => !existingKeys.has(i.issue.toLowerCase()))
  const chinaIssues = [...chinaIssuesBase, ...supplemental].slice(0, 5)

  // Split negative insights by checking which platforms the issue category came from
  const overseasNeg = negInsights.filter(ni => {
    // Check if any feeds with this issue category come from overseas platforms
    const feeds = regionFeeds.overseas || []
    return feeds.some(f => f.issueType === ni.issue || f.issueType === ni.category)
  })
  const chinaNeg = negInsights.filter(ni => {
    const feeds = regionFeeds.china || []
    return feeds.some(f => f.issueType === ni.issue || f.issueType === ni.category)
  })

  // Split positive themes by region feeds
  const overseasThemes = posThemes.filter(t => {
    const feeds = regionFeeds.overseas || []
    return feeds.some(f => f.sentiment === 'positive' && (f.summary + f.title).toLowerCase().includes(t.theme.toLowerCase().split(' ')[0]))
  })
  const chinaThemes = posThemes.filter(t => {
    const feeds = regionFeeds.china || []
    return feeds.some(f => f.sentiment === 'positive' && (f.summary + f.title).toLowerCase().includes(t.theme.toLowerCase().split(' ')[0]))
  })

  const platformCount = new Set(data.feeds.map(f => f.platform)).size

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: loaded ? 1 : 0 }}
      transition={{ duration: 1 }}
      className="h-screen w-screen bg-[var(--color-bg)] flex flex-col overflow-hidden p-3"
    >
      <div className="wall-frame flex-1 flex flex-col min-h-0 overflow-hidden">

        <TopHeader
          dataMode={data.dataMode}
          lastFetchedAt={data.lastFetchedAt}
        />

        <div className="wall-divider mx-8" />

        <div className="flex-1 flex flex-col min-h-0 px-8 py-4">
          <ScreenRotator>
            {(screen: ScreenId) => {
              switch (screen) {
                case 'global':
                  return (
                    <GlobalMapScreen
                      feeds={data.feeds}
                      geoPoints={data.geoPoints || []}
                      platformCount={platformCount}
                    />
                  )
                case 'overseas':
                  return (
                    <ReviewsScreen
                      title="Overseas Reviews & Top Issues"
                      subtitle="YouTube / Discord / Amazon"
                      region="overseas"
                      reviews={feedsToReviews(regionFeeds.overseas, regionSummaries.overseas?.quoteSnippets)}
                      issues={issuesToCards(overseasIssues, overseasNeg, 'overseas')}
                      kpis={computeKpis(regionFeeds.overseas)}
                      positiveTop3={getPositiveTop3(regionFeeds.overseas, overseasThemes, regionSummaries.overseas, 'overseas')}
                      negativeTop3={getNegativeTop3(regionFeeds.overseas, overseasNeg, regionSummaries.overseas, 'overseas')}
                    />
                  )
                case 'china':
                  return (
                    <ReviewsScreen
                      title="国内评论 & 热点问题"
                      subtitle="京东 / 小红书 / 天猫"
                      region="china"
                      reviews={feedsToReviews(regionFeeds.china, regionSummaries.china?.quoteSnippets)}
                      issues={issuesToCards(chinaIssues, chinaNeg, 'china',
                      )}
                      kpis={computeKpis(regionFeeds.china)}
                      positiveTop3={getPositiveTop3(regionFeeds.china, chinaThemes, regionSummaries.china, 'china')}
                      negativeTop3={getNegativeTop3(regionFeeds.china, chinaNeg, regionSummaries.china, 'china')}
                    />
                  )
              }
            }}
          </ScreenRotator>
        </div>

        <div className="wall-divider mx-8" />

        <BottomInfoBar
          ticker={data.ticker}
          sources={data.sourceStatus}
        />
      </div>
    </motion.div>
  )
}
