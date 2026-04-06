'use client'

import { useEffect, useState, useRef } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { ThumbsUp, ThumbsDown, MessageSquare, Lightbulb } from 'lucide-react'
import type { ReviewItem } from '../ReviewCard'
import type { IssueItem } from '../IssueCard'
import { PLATFORM_COLORS, PLATFORM_NAMES } from '@/lib/platform-meta'

interface KpiData {
  mentions24h: string
  positiveRatio: string
  negativeRatio: string
}

interface Props {
  title: string
  subtitle?: string
  region: 'overseas' | 'china'
  reviews: ReviewItem[]
  issues: IssueItem[]
  kpis: KpiData
  positiveTop3: string[]
  negativeTop3: string[]
}

// Build display-name → color lookup from shared constants (covers all 14 platforms)
const platformColors: Record<string, string> = Object.fromEntries(
  Object.entries(PLATFORM_NAMES).map(([key, name]) => [name, PLATFORM_COLORS[key] || '#5a7a9a'])
)

export function ReviewsScreen({ title, subtitle, region, reviews, issues, kpis, positiveTop3, negativeTop3 }: Props) {
  const VISIBLE = 15
  const ROTATE_MS = 3000
  const [offset, setOffset] = useState(0)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  useEffect(() => {
    if (reviews.length <= VISIBLE) return
    timerRef.current = setInterval(() => {
      setOffset(prev => (prev + 1) % reviews.length)
    }, ROTATE_MS)
    return () => { if (timerRef.current) clearInterval(timerRef.current) }
  }, [reviews.length])

  const visible: ReviewItem[] = []
  for (let i = 0; i < Math.min(VISIBLE, reviews.length); i++) {
    visible.push(reviews[(offset + i) % reviews.length])
  }

  const isOverseas = region === 'overseas'
  const lblProblem = isOverseas ? 'Issue' : '问题'
  const lblSuggestion = isOverseas ? 'Fix' : '建议'
  const lblPositive = isOverseas ? 'Top 3 Positive' : 'Top 3 好评'
  const lblNegative = isOverseas ? 'Top 3 Negative' : 'Top 3 差评'
  const lblRecent = isOverseas ? 'Recent Reviews' : '最新评论'
  const lblTotal = isOverseas ? 'total' : '条'
  const lblIssues = isOverseas ? 'Top Issues & Insights' : '热点问题 & 改进建议'
  const lblNoIssues = isOverseas ? 'No issues detected' : '暂无问题'
  const lblNoData = isOverseas ? 'No data' : '暂无数据'
  const lblMentions = isOverseas ? 'mentions' : '次提及'

  return (
    <div className="flex-1 flex flex-col min-h-0 gap-2">
      {/* Section header */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.5 }}
        className="flex items-center justify-center gap-3"
      >
        <h2 className="text-[1.3rem] font-semibold text-[var(--color-text-primary)] tracking-wide">
          {title}
        </h2>
        {subtitle && (
          <span className="text-[0.85rem] text-[var(--color-text-muted)]">{subtitle}</span>
        )}
      </motion.div>

      {/* Main content: left (reviews) + right (issues) */}
      <div className="flex-1 flex min-h-0 gap-5">

        {/* ═══ LEFT COLUMN ═══ */}
        <div className="flex-1 flex flex-col min-h-0 gap-2.5">

          {/* Row 1: TOP 3 Positive + TOP 3 Negative */}
          <div className="flex gap-4">
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.1, duration: 0.45 }}
              className="flex-1 wall-card px-5 py-3.5"
            >
              <div className="flex items-center gap-2 mb-2.5">
                <ThumbsUp size={16} className="text-[var(--color-positive)]" style={{ opacity: 0.7 }} />
                <span className="text-[0.85rem] font-bold text-[var(--color-positive)] uppercase tracking-[0.1em]" style={{ opacity: 0.8 }}>
                  {lblPositive}
                </span>
              </div>
              <div className="flex flex-col gap-2.5">
                {positiveTop3.length > 0 ? positiveTop3.map((text, i) => (
                  <div key={i} className="flex items-start gap-2.5">
                    <span className="text-[0.85rem] font-bold text-[var(--color-positive)] mt-0.5 shrink-0 tabular-nums" style={{ opacity: 0.5 }}>
                      {i + 1}.
                    </span>
                    <p className="text-[1rem] text-[var(--color-text-primary)] leading-snug line-clamp-2 break-words">
                      {text}
                    </p>
                  </div>
                )) : (
                  <p className="text-[0.9rem] text-[var(--color-text-muted)]">{lblNoData}</p>
                )}
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.15, duration: 0.45 }}
              className="flex-1 wall-card px-5 py-3.5"
            >
              <div className="flex items-center gap-2 mb-2.5">
                <ThumbsDown size={16} className="text-[var(--color-negative)]" style={{ opacity: 0.7 }} />
                <span className="text-[0.85rem] font-bold text-[var(--color-negative)] uppercase tracking-[0.1em]" style={{ opacity: 0.8 }}>
                  {lblNegative}
                </span>
              </div>
              <div className="flex flex-col gap-2.5">
                {negativeTop3.length > 0 ? negativeTop3.map((text, i) => (
                  <div key={i} className="flex items-start gap-2.5">
                    <span className="text-[0.85rem] font-bold text-[var(--color-negative)] mt-0.5 shrink-0 tabular-nums" style={{ opacity: 0.5 }}>
                      {i + 1}.
                    </span>
                    <p className="text-[1rem] text-[var(--color-text-primary)] leading-snug line-clamp-2 break-words">
                      {text}
                    </p>
                  </div>
                )) : (
                  <p className="text-[0.9rem] text-[var(--color-text-muted)]">{lblNoData}</p>
                )}
              </div>
            </motion.div>
          </div>

          {/* Row 2: Scrolling recent reviews — fills remaining space */}
          <div className="flex-1 flex flex-col min-h-0">
            <div className="flex items-center gap-2 mb-1.5">
              <MessageSquare size={14} className="text-[var(--color-accent)]" style={{ opacity: 0.5 }} />
              <span className="text-[0.78rem] font-bold text-[var(--color-text-secondary)] uppercase tracking-[0.1em]">
                {lblRecent}
              </span>
              <span className="text-[0.68rem] text-[var(--color-text-muted)] ml-auto tabular-nums">
                {reviews.length} {lblTotal}
              </span>
            </div>

            <div className="flex-1 flex flex-col gap-1 min-h-0 overflow-hidden">
              <AnimatePresence mode="popLayout">
                {visible.map((item) => {
                  const pColor = platformColors[item.source] || '#5a7a9a'
                  return (
                    <motion.div
                      key={item.id}
                      layout
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -10 }}
                      transition={{ duration: 0.35 }}
                      className="wall-card px-4 py-1.5 flex items-center gap-3"
                    >
                      <div
                        className="w-[3px] h-6 rounded-full shrink-0"
                        style={{
                          background: item.sentiment === 'positive' ? 'var(--color-positive)'
                            : item.sentiment === 'negative' ? 'var(--color-negative)'
                            : 'var(--color-neutral-tone)',
                          opacity: 0.5,
                        }}
                      />
                      <span
                        className="px-2 py-0.5 rounded text-[0.68rem] font-bold text-white shrink-0 tracking-wide min-w-[52px] text-center"
                        style={{ background: pColor, opacity: 0.9 }}
                      >
                        {item.source}
                      </span>
                      <p className="flex-1 text-[0.85rem] text-[var(--color-text-primary)] leading-snug line-clamp-1 min-w-0">
                        {item.text}
                      </p>
                      {item.author && (
                        <span className="text-[0.6rem] text-[var(--color-text-muted)] shrink-0 max-w-[90px] truncate">
                          {item.author}
                        </span>
                      )}
                    </motion.div>
                  )
                })}
              </AnimatePresence>
            </div>
          </div>
        </div>

        {/* Vertical divider */}
        <div className="w-px bg-[var(--color-divider)] self-stretch my-2" />

        {/* ═══ RIGHT COLUMN: Top Issues & Insights ═══ */}
        <div className="w-[420px] shrink-0 flex flex-col min-h-0">
          <div className="flex items-center gap-2 mb-3">
            <Lightbulb size={15} className="text-[var(--color-negative)]" style={{ opacity: 0.6 }} />
            <span className="text-[0.82rem] font-bold text-[var(--color-text-secondary)] uppercase tracking-[0.1em]">
              {lblIssues}
            </span>
          </div>

          <div className="flex-1 flex flex-col gap-2 min-h-0 overflow-hidden">
            {issues.length === 0 ? (
              <div className="flex-1 flex items-center justify-center">
                <p className="text-[0.9rem] text-[var(--color-text-muted)]">{lblNoIssues}</p>
              </div>
            ) : (
              issues.slice(0, 4).map((issue, i) => (
                <motion.div
                  key={issue.id}
                  initial={{ opacity: 0, x: 8 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.2 + i * 0.08, duration: 0.45 }}
                  className="wall-card px-5 py-3 flex flex-col gap-1.5"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="text-[0.78rem] font-bold text-[var(--color-text-muted)] tabular-nums shrink-0">
                      #{i + 1}
                    </span>
                    <span className="flex-1 text-[0.95rem] font-semibold text-[var(--color-text-primary)] leading-tight truncate">
                      {issue.title}
                    </span>
                    <span className={`badge-severity badge-${issue.priority.toLowerCase()}`}>
                      {issue.priority}
                    </span>
                  </div>
                  {/* Problem description */}
                  <div className="flex items-start gap-1.5 pl-6">
                    <span className="text-[0.7rem] text-[var(--color-negative)] font-bold shrink-0 mt-px min-w-[32px]" style={{ opacity: 0.7 }}>{lblProblem}</span>
                    <p className="text-[0.8rem] text-[var(--color-text-secondary)] leading-snug line-clamp-2">
                      {issue.description}
                    </p>
                  </div>
                  {/* Improvement suggestion */}
                  {issue.suggestion && (
                    <div className="flex items-start gap-1.5 pl-6">
                      <span className="text-[0.7rem] text-[var(--color-positive)] font-bold shrink-0 mt-px min-w-[32px]" style={{ opacity: 0.7 }}>{lblSuggestion}</span>
                      <p className="text-[0.8rem] text-[var(--color-text-secondary)] leading-snug line-clamp-2">
                        {issue.suggestion}
                      </p>
                    </div>
                  )}
                  {(issue.mentionCount || issue.platforms) && (
                    <div className="flex items-center gap-2 pl-6">
                      {issue.mentionCount && (
                        <span className="text-[0.62rem] text-[var(--color-text-muted)] tabular-nums">
                          {issue.mentionCount} {lblMentions}
                        </span>
                      )}
                      {issue.platforms?.map(p => (
                        <span key={p} className="badge-platform text-[0.58rem]">{p}</span>
                      ))}
                    </div>
                  )}
                </motion.div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Bottom KPI strip */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.5, duration: 0.5 }}
        className="wall-card flex items-center justify-center gap-14 px-8 py-2.5"
      >
        <KpiStat label="24h Mentions" value={kpis.mentions24h} />
        <div className="w-px h-5 bg-[var(--color-divider)]" />
        <KpiStat label="Positive Ratio" value={kpis.positiveRatio} color="var(--color-positive)" />
        <div className="w-px h-5 bg-[var(--color-divider)]" />
        <KpiStat label="Negative Ratio" value={kpis.negativeRatio} color="var(--color-negative)" />
      </motion.div>
    </div>
  )
}

function KpiStat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div className="flex items-baseline gap-3">
      <span className="text-[0.72rem] text-[var(--color-text-muted)] font-medium uppercase tracking-[0.1em]">
        {label}
      </span>
      <span
        className="text-[1.35rem] font-bold tabular-nums leading-none"
        style={{ color: color || 'var(--color-text-primary)' }}
      >
        {value}
      </span>
    </div>
  )
}
