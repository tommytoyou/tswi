import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/api';
import { checkFeedHealth } from '@/lib/feed-health';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/health/feeds (session required)
 *
 * Newest data timestamp, age and OK / STALE / DOWN for every upstream feed,
 * plus the staleness thresholds used.
 */
export async function GET() {
  const denied = await requireAuth();
  if (denied) return denied;

  const report = await checkFeedHealth();
  return NextResponse.json({ success: true, data: report }, { headers: { 'Cache-Control': 'no-store' } });
}
