'use client'

import { motion } from 'framer-motion'
import type { SourceStatus } from '@/lib/ingestion/types'
import { PLATFORM_LABELS } from '@/lib/platform-meta'

const statusDot: Record<string, string> = {
  live: 'bg-emerald-400/50',
  cached: 'bg-teal-400/35',
  sample: 'bg-amber-400/30',
  unavailable: 'bg-white/8',
}

interface Props {
  ticker?: string[]
  sources?: SourceStatus[]
}

export function BottomInfoBar({ ticker, sources }: Props) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ delay: 0.8, duration: 0.6 }}
      className="flex items-center justify-between px-10 py-3"
    >
      {/* Left: ticker / focus message */}
      <div className="flex-1 overflow-hidden">
        {ticker && ticker.length > 0 && (
          <div className="relative overflow-hidden">
            <div className="absolute left-0 top-0 bottom-0 w-8 bg-gradient-to-r from-[var(--color-panel)] to-transparent z-10" />
            <div className="absolute right-0 top-0 bottom-0 w-8 bg-gradient-to-l from-[var(--color-panel)] to-transparent z-10" />
            <div className="ticker-scroll flex gap-16 whitespace-nowrap">
              {[...ticker, ...ticker, ...ticker].map((text, i) => (
                <span key={i} className="text-[0.65rem] text-[var(--color-text-muted)] flex items-center gap-2">
                  <span className="w-1 h-1 rounded-full bg-[var(--color-accent)] opacity-20" />
                  {text}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Right: source status dots */}
      {sources && sources.length > 0 && (
        <div className="flex items-center gap-3 shrink-0 ml-6">
          <span className="text-[0.55rem] text-[var(--color-text-muted)] uppercase tracking-wider">Sources</span>
          {sources.map(s => (
            <div key={s.platform} className="flex items-center gap-1">
              <span className={`w-[4px] h-[4px] rounded-full ${statusDot[s.status] || statusDot.unavailable}`} />
              <span className="text-[0.55rem] text-[var(--color-text-muted)]">
                {PLATFORM_LABELS[s.platform] || s.platform}
              </span>
            </div>
          ))}
        </div>
      )}
    </motion.div>
  )
}
