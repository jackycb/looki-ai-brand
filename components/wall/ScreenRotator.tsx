'use client'

import { useEffect, useState, useCallback } from 'react'
import { motion, AnimatePresence } from 'framer-motion'

export type ScreenId = 'global' | 'overseas' | 'china'

const SCREENS: ScreenId[] = ['global', 'overseas', 'china']
const SCREEN_DURATION: Record<ScreenId, number> = {
  global: 10_000,
  overseas: 20_000,
  china: 20_000,
}

interface Props {
  children: (screen: ScreenId) => React.ReactNode
  onScreenChange?: (screen: ScreenId) => void
}

export function ScreenRotator({ children, onScreenChange }: Props) {
  const [current, setCurrent] = useState<ScreenId>('global')
  const [direction, setDirection] = useState(1)

  const goNext = useCallback(() => {
    setCurrent(prev => {
      const idx = SCREENS.indexOf(prev)
      const next = SCREENS[(idx + 1) % SCREENS.length]
      setDirection(1)
      return next
    })
  }, [])

  useEffect(() => {
    const id = setTimeout(goNext, SCREEN_DURATION[current])
    return () => clearTimeout(id)
  }, [current, goNext])

  useEffect(() => {
    onScreenChange?.(current)
  }, [current, onScreenChange])

  return (
    <div className="flex-1 flex flex-col min-h-0 relative">
      {/* Page indicators */}
      <div className="absolute top-3 right-0 flex items-center gap-2 z-10">
        {SCREENS.map(s => (
          <button
            key={s}
            onClick={() => { setDirection(SCREENS.indexOf(s) > SCREENS.indexOf(current) ? 1 : -1); setCurrent(s) }}
            className={`rounded-full transition-all duration-500 ${
              s === current
                ? 'w-7 h-[4px] bg-[var(--color-accent)]/50'
                : 'w-[4px] h-[4px] bg-white/10 hover:bg-white/15'
            }`}
          />
        ))}
      </div>

      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={current}
          initial={{ opacity: 0, x: direction * 40 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: direction * -40 }}
          transition={{ duration: 0.5, ease: [0.25, 0.1, 0.25, 1] }}
          className="flex-1 flex flex-col min-h-0"
        >
          {children(current)}
        </motion.div>
      </AnimatePresence>
    </div>
  )
}
