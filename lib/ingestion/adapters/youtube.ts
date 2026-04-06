import type { SourceAdapter, RawItem } from '../types'
import { PLATFORM_CONFIG } from '../config'

const API_BASE = 'https://www.googleapis.com/youtube/v3'

function getApiKey(): string | undefined {
  return process.env.YOUTUBE_API_KEY
}

interface YTSearchItem {
  id: { videoId: string }
  snippet: {
    title: string
    description: string
    channelTitle: string
    publishedAt: string
  }
}

interface YTCommentItem {
  id: string
  snippet: {
    topLevelComment: {
      snippet: {
        textDisplay: string
        authorDisplayName: string
        publishedAt: string
      }
    }
  }
}

async function searchVideos(keywords: string[], apiKey: string): Promise<YTSearchItem[]> {
  const cfg = PLATFORM_CONFIG.youtube
  const query = keywords.join(' | ')
  const url = `${API_BASE}/search?part=snippet&q=${encodeURIComponent(query)}&type=video&maxResults=${cfg.maxResults}&order=${cfg.order}&key=${apiKey}`

  const res = await fetch(url)
  if (!res.ok) {
    const err = await res.text()
    throw new Error(`YouTube search failed (${res.status}): ${err}`)
  }
  const data = await res.json()
  return data.items || []
}

async function getComments(videoId: string, apiKey: string, max: number): Promise<YTCommentItem[]> {
  const url = `${API_BASE}/commentThreads?part=snippet&videoId=${videoId}&maxResults=${max}&order=relevance&key=${apiKey}`
  try {
    const res = await fetch(url)
    if (!res.ok) return []
    const data = await res.json()
    return data.items || []
  } catch {
    return []
  }
}

export const youtubeAdapter: SourceAdapter = {
  name: 'youtube',
  priority: 'A',
  description: 'YouTube Data API v3 — search videos + extract comments',
  requiresAuth: true,

  isAvailable(): boolean {
    return !!getApiKey()
  },

  async fetch(keywords: string[]): Promise<RawItem[]> {
    const apiKey = getApiKey()
    if (!apiKey) throw new Error('YOUTUBE_API_KEY not set')

    const items: RawItem[] = []
    const videos = await searchVideos(keywords, apiKey)

    for (const video of videos) {
      items.push({
        rawId: video.id.videoId,
        platform: 'youtube',
        title: video.snippet.title,
        body: video.snippet.description,
        author: video.snippet.channelTitle,
        url: `https://www.youtube.com/watch?v=${video.id.videoId}`,
        publishedAt: video.snippet.publishedAt,
        rawCategory: 'review',
      })

      const comments = await getComments(video.id.videoId, apiKey, PLATFORM_CONFIG.youtube.commentsPerVideo)
      for (const comment of comments) {
        const c = comment.snippet.topLevelComment.snippet
        items.push({
          rawId: `${video.id.videoId}-c-${comment.id}`,
          platform: 'youtube',
          title: `Comment on: ${video.snippet.title}`,
          body: c.textDisplay.replace(/<[^>]*>/g, ''),
          author: c.authorDisplayName,
          url: `https://www.youtube.com/watch?v=${video.id.videoId}`,
          publishedAt: c.publishedAt,
          rawCategory: 'comment',
        })
      }
    }

    return items
  },
}
