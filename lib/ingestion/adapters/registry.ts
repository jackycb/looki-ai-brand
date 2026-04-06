import type { SourceAdapter, Platform } from '../types'
import { youtubeAdapter } from './youtube'
import { discordAdapter } from './discord'
import { amazonAdapter } from './amazon'
import { jdAdapter } from './jd'
import { tmallAdapter } from './tmall'
import { xiaohongshuAdapter } from './xiaohongshu'
import { xAdapter } from './x'

export const allAdapters: SourceAdapter[] = [
  youtubeAdapter,
  discordAdapter,
  xAdapter,
  amazonAdapter,
  jdAdapter,
  tmallAdapter,
  xiaohongshuAdapter,
]

export function getAdapter(platform: Platform): SourceAdapter | undefined {
  return allAdapters.find(a => a.name === platform)
}

export function getAvailableAdapters(): SourceAdapter[] {
  return allAdapters.filter(a => a.isAvailable())
}

export function getAdapterStatus(): Array<{
  name: Platform
  priority: string
  available: boolean
  description: string
}> {
  return allAdapters.map(a => ({
    name: a.name,
    priority: a.priority,
    available: a.isAvailable(),
    description: a.description,
  }))
}
