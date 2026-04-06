import { NextResponse } from 'next/server'
import { loadWallData } from '@/lib/ingestion/loader'
import { ensureSchedulerRunning, getSchedulerStatus } from '@/lib/ingestion/scheduler'
import { getDataMode } from '@/lib/ingestion/config'

// Auto-fetch scheduler: starts when AUTO_FETCH=true and DATA_MODE=real
// Default interval: FETCH_INTERVAL_MIN (120 min = 2 hours)
// Chrome zombie processes are cleaned up by killOrphanChromeProcesses() in chromedriver.ts
if (process.env.AUTO_FETCH === 'true' && getDataMode() === 'real' && process.env.NEXT_PHASE !== 'phase-production-build') {
  ensureSchedulerRunning()
}

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const data = await loadWallData()
    const scheduler = getSchedulerStatus()

    return NextResponse.json({
      ...data,
      scheduler: {
        running: scheduler.running,
        isFetching: scheduler.isFetching,
        lastFetchAt: scheduler.lastFetchAt,
        intervalMinutes: scheduler.intervalMinutes,
        llmEnabled: scheduler.llmEnabled,
      },
    })
  } catch (err) {
    console.error('[wall-data] Error:', err)
    const emptyRegionSummary = { region: 'overseas' as const, bullets: ['Error loading data'], topIssues: [], quoteSnippets: [] as Array<{ text: string; platform: string; source?: string; sourceUrl?: string; publishedAt?: string }>, overallSentiment: 'neutral' as const, totalItems: 0, positiveRatio: 0 }
    return NextResponse.json({
      feeds: [],
      regionFeeds: { overseas: [], china: [] },
      regionSummaries: { overseas: emptyRegionSummary, china: { ...emptyRegionSummary, region: 'china' as const } },
      kpis: [
        { label: '24h Mentions', value: '0', sublabel: 'error' },
        { label: 'Positive', value: '—', sublabel: '' },
        { label: 'Negative', value: '—', sublabel: '' },
        { label: 'Top Issue', value: '—', sublabel: '' },
      ],
      platformSummaries: [],
      geoPoints: [],
      topIssues: [],
      positiveThemes: [],
      negativeInsights: [],
      ticker: ['Error loading data — check server logs'],
      sourceStatus: [],
      dataMode: 'sample',
      lastFetchedAt: null,
      scheduler: { running: false, isFetching: false, lastFetchAt: null, intervalMinutes: 120, llmEnabled: false },
    })
  }
}
