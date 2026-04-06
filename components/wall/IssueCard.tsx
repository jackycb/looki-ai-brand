'use client'

import { motion } from 'framer-motion'
import { AlertTriangle, AlertCircle, Info } from 'lucide-react'
import { PLATFORM_NAMES } from '@/lib/platform-meta'

export interface IssueItem {
  id: string
  title: string
  description: string
  suggestion?: string
  priority: 'P0' | 'P1' | 'P2'
  mentionCount?: number
  platforms?: string[]
}

const priorityConfig: Record<string, { icon: typeof AlertTriangle; badgeClass: string }> = {
  P0: { icon: AlertTriangle, badgeClass: 'badge-severity badge-p0' },
  P1: { icon: AlertCircle, badgeClass: 'badge-severity badge-p1' },
  P2: { icon: Info, badgeClass: 'badge-severity badge-p2' },
}

const platformLabels = PLATFORM_NAMES

interface Props {
  item: IssueItem
  index: number
}

export function IssueCard({ item, index }: Props) {
  const cfg = priorityConfig[item.priority] || priorityConfig.P2
  const Icon = cfg.icon

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.2 + index * 0.1, duration: 0.45 }}
      className="wall-card px-5 py-4 flex flex-col gap-2.5"
    >
      {/* Title row */}
      <div className="flex items-center gap-3">
        <Icon size={16} className="shrink-0 text-[var(--color-text-muted)]" style={{ opacity: 0.6 }} />
        <span className="flex-1 text-[1rem] font-semibold text-[var(--color-text-primary)] leading-tight truncate">
          {item.title}
        </span>
        <span className={cfg.badgeClass}>{item.priority}</span>
      </div>

      {/* Description */}
      <p className="text-[0.82rem] text-[var(--color-text-secondary)] leading-relaxed line-clamp-2 pl-7">
        {item.description}
      </p>

      {/* Meta */}
      {(item.mentionCount || item.platforms) && (
        <div className="flex items-center gap-3 pl-7">
          {item.mentionCount && (
            <span className="text-[0.65rem] text-[var(--color-text-muted)] tabular-nums">
              {item.mentionCount} mentions
            </span>
          )}
          {item.platforms?.map(p => (
            <span key={p} className="badge-platform">{platformLabels[p] || p}</span>
          ))}
        </div>
      )}
    </motion.div>
  )
}
