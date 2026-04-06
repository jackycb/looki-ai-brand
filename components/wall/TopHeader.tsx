'use client'

import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'

interface Props {
  dataMode: 'live' | 'cached' | 'mixed' | 'sample'
  lastFetchedAt: string | null
}

function formatAge(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  return hrs < 24 ? `${hrs}h ago` : `${Math.floor(hrs / 24)}d ago`
}

export function TopHeader({ dataMode, lastFetchedAt }: Props) {
  const [time, setTime] = useState('')
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    setMounted(true)
    const tick = () =>
      setTime(
        new Date().toLocaleTimeString('en-US', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        })
      )
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [])

  const badgeConfig: Record<string, { label: string; className: string }> = {
    live:   { label: 'LIVE',   className: 'badge-status badge-live' },
    cached: { label: 'CACHED', className: 'badge-status badge-live' },  // same green, different label
    mixed:  { label: 'MIXED',  className: 'badge-status badge-sample' },
    sample: { label: 'SAMPLE', className: 'badge-status badge-sample' },
  }
  const badge = badgeConfig[dataMode] || badgeConfig.sample

  return (
    <motion.header
      initial={{ opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.8, ease: 'easeOut' }}
      className="flex items-center justify-between px-10 py-5"
    >
      {/* Left: branding */}
      <div className="flex items-baseline gap-1.5">
        <h1 className="text-[1.7rem] font-bold tracking-[0.03em] text-[var(--color-text-primary)]">
          Looki
        </h1>
        <span className="text-[1.7rem] font-light tracking-[0.03em] text-[var(--color-text-secondary)]">
          Intelligence Wall
        </span>
        <span className={`${badge.className} ml-4`}>
          {badge.label}
        </span>
      </div>

      {/* Right: time */}
      <div className="flex items-center gap-5">
        {lastFetchedAt && (
          <span className="text-[0.8rem] text-[var(--color-text-muted)]">
            Updated {formatAge(lastFetchedAt)}
          </span>
        )}
        <span className="font-mono text-[1.1rem] text-[var(--color-text-secondary)] tracking-[0.15em] tabular-nums">
          {mounted ? time : '--:--:--'}
        </span>
      </div>
    </motion.header>
  )
}
