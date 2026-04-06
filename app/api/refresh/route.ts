import { NextResponse } from 'next/server'
import { triggerFetch, getSchedulerStatus } from '@/lib/ingestion/scheduler'

export const dynamic = 'force-dynamic'

export async function POST() {
  try {
    await triggerFetch()
    return NextResponse.json({ ok: true, ...getSchedulerStatus() })
  } catch (err) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 })
  }
}
