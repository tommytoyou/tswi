import { NextResponse } from 'next/server';
import { loadFullCatalog } from '@/lib/full-catalog';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// A due catalog refresh (CelesTrak, SATCAT, Space-Track) can take a while
export const maxDuration = 60;

/**
 * GET /api/satellites/catalog
 *
 * Every tracked object TSWI has orbit data for, in compact rows:
 * [noradId, name, owner, type, line1, line2]. type is P payload,
 * R rocket body, D debris, U unknown. owner is the SATCAT owner code.
 */
export async function GET() {
  try {
    const catalog = await loadFullCatalog();
    return NextResponse.json(
      { success: true, fields: ['noradId', 'name', 'owner', 'type', 'line1', 'line2'], ...catalog },
      { headers: { 'Cache-Control': 'public, s-maxage=900, stale-while-revalidate=3600' } }
    );
  } catch (error: any) {
    console.error('[CATALOG] Failed to build catalog:', error);
    return NextResponse.json({ success: false, error: 'Catalog unavailable' }, { status: 503 });
  }
}
