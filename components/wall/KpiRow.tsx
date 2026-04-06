'use client'

import { motion } from 'framer-motion'
import { KpiCard } from './KpiCard'

interface KpiItem {
  label: string
  value: string
  sublabel?: string
  color?: string
}

interface Props {
  items: KpiItem[]
}

export function KpiRow({ items }: Props) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ delay: 0.3, duration: 0.6 }}
      className="flex items-center justify-center gap-14 py-3"
    >
      {items.map((item, i) => (
        <div key={item.label} className="flex items-center gap-14">
          {i > 0 && <div className="w-px h-8 bg-[var(--color-divider)]" />}
          <KpiCard
            label={item.label}
            value={item.value}
            sublabel={item.sublabel}
            color={item.color}
            index={i}
          />
        </div>
      ))}
    </motion.div>
  )
}
