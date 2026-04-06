'use client'

import { motion } from 'framer-motion'

interface Props {
  label: string
  value: string
  sublabel?: string
  index: number
  color?: string
}

export function KpiCard({ label, value, sublabel, index, color }: Props) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.2 + index * 0.08, duration: 0.5 }}
      className="flex flex-col items-center gap-1"
    >
      <span className="text-[0.7rem] text-[var(--color-text-muted)] font-medium uppercase tracking-[0.12em]">
        {label}
      </span>
      <span
        className="text-[2rem] font-bold tabular-nums leading-none"
        style={{ color: color || 'var(--color-text-primary)' }}
      >
        {value}
      </span>
      {sublabel && (
        <span className="text-[0.65rem] text-[var(--color-text-muted)]">{sublabel}</span>
      )}
    </motion.div>
  )
}
