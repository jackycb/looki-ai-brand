'use client'

import { motion } from 'framer-motion'
import { Globe } from 'lucide-react'
import { WorldMap } from '../WorldMap'
import { KpiRow } from '../KpiRow'
import type { FeedItem, GeoPoint } from '@/lib/ingestion/types'

interface Props {
  feeds: FeedItem[]
  geoPoints: GeoPoint[]
  platformCount: number
}

export function GlobalMapScreen({ feeds, geoPoints, platformCount }: Props) {
  const total = feeds.length
  const pos = feeds.filter(f => f.sentiment === 'positive').length
  const neu = feeds.filter(f => f.sentiment === 'neutral').length
  const neg = feeds.filter(f => f.sentiment === 'negative').length
  const pct = (n: number) => (total > 0 ? Math.round((n / total) * 100) : 0)

  const kpis = [
    { label: 'Total Mentions', value: total.toLocaleString(), sublabel: `${platformCount} platforms` },
    { label: 'Positive', value: `${pct(pos)}%`, sublabel: `${pos} items`, color: 'var(--color-positive)' },
    { label: 'Neutral', value: `${pct(neu)}%`, sublabel: `${neu} items` },
    { label: 'Negative', value: `${pct(neg)}%`, sublabel: `${neg} items`, color: neg > 0 ? 'var(--color-negative)' : undefined },
  ]

  return (
    <div className="flex-1 flex flex-col min-h-0 gap-2">
      {/* Section title */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.5 }}
        className="flex items-center justify-center gap-3 pt-1"
      >
        <Globe size={18} className="text-[var(--color-accent)]" style={{ opacity: 0.5 }} />
        <h2 className="text-[1.15rem] font-semibold text-[var(--color-text-primary)] tracking-wide">
          Global Sentiment Overview
        </h2>
      </motion.div>

      {/* KPI row */}
      <KpiRow items={kpis} />

      <div className="wall-divider mx-8" />

      {/* World map — takes remaining space */}
      <div className="flex-1 min-h-0">
        <WorldMap points={geoPoints} />
      </div>

      {/* Bottom caption */}
      <motion.p
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.8, duration: 0.6 }}
        className="text-[0.7rem] text-[var(--color-text-muted)] text-center pb-1"
      >
        Comments and feedback volume across the globe &middot; {geoPoints.length} regions &middot; Auto-refreshes every 10 min
      </motion.p>
    </div>
  )
}
