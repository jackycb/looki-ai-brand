'use client'

import { motion } from 'framer-motion'

export interface ReviewItem {
  id: string
  text: string
  source: string
  sentiment: 'positive' | 'neutral' | 'negative'
  author?: string
  date?: string
}

const sentimentConfig: Record<string, { color: string; label: string; badgeClass: string }> = {
  positive: { color: 'var(--color-positive)', label: 'Positive', badgeClass: 'badge-sentiment badge-positive' },
  neutral:  { color: 'var(--color-neutral-tone)', label: 'Neutral', badgeClass: 'badge-sentiment badge-neutral' },
  negative: { color: 'var(--color-negative)', label: 'Negative', badgeClass: 'badge-sentiment badge-negative' },
}

interface Props {
  item: ReviewItem
  index: number
}

export function ReviewCard({ item, index }: Props) {
  const cfg = sentimentConfig[item.sentiment] || sentimentConfig.neutral

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.15 + index * 0.08, duration: 0.45 }}
      className="wall-card px-5 py-4 flex gap-4"
    >
      {/* Sentiment indicator line */}
      <div
        className="w-[3px] rounded-full shrink-0 self-stretch"
        style={{ background: cfg.color, opacity: 0.5 }}
      />

      {/* Content */}
      <div className="flex-1 min-w-0 flex flex-col gap-2">
        <p className="text-[0.95rem] text-[var(--color-text-primary)] leading-relaxed line-clamp-2">
          {item.text}
        </p>
        <div className="flex items-center gap-3">
          <span className="text-[0.7rem] text-[var(--color-text-muted)] font-medium">
            {item.source}
          </span>
          {item.author && (
            <>
              <span className="text-[0.55rem] text-[var(--color-text-muted)]">·</span>
              <span className="text-[0.65rem] text-[var(--color-text-muted)] truncate max-w-[140px]">
                {item.author}
              </span>
            </>
          )}
          <span className={cfg.badgeClass + ' ml-auto shrink-0'}>
            {cfg.label}
          </span>
        </div>
      </div>
    </motion.div>
  )
}
