import { getCollection, getDb } from '@/lib/db';
import { loadTleCatalog, parseTleText, CELESTRAK_USER_AGENT } from '@/lib/tle-catalog';
import { refreshSatcatIfStale } from '@/lib/satcat';

/**
 * Full public catalog of tracked objects for the globe.
 *
 * Active satellites come from the shared CelesTrak catalog (tle_catalog).
 * Debris, rocket bodies and inactive objects come from Space-Track's full GP
 * catalog when SPACE_TRACK_USERNAME and SPACE_TRACK_PASSWORD are set; it is
 * downloaded at most once every 2 hours (Space-Track asks for no more than
 * once an hour) into gp_full_catalog. Owner country and object type come from
 * the CelesTrak SATCAT (collection satcat). Objects SATCAT lists as decayed
 * are left out.
 */

interface GpFullRecord {
  noradId: string;
  name: string;
  line1: string;
  line2: string;
}

interface FullMeta {
  _id: string;
  lastAttemptAt?: Date;
  lastSuccessAt?: Date;
  lastStatus?: string;
  count?: number;
}

const GP_FULL = 'gp_full_catalog';
const GP_FULL_STAGING = 'gp_full_catalog_staging';
const META_COLLECTION = 'tle_catalog_meta';
const META_ID = 'spacetrack_full';
const REFRESH_MS = 2 * 60 * 60 * 1000;
const ST_BASE = 'https://www.space-track.org';
const ST_FULL_GP =
  '/basicspacedata/query/class/gp/decay_date/null-val/epoch/%3Enow-30/orderby/norad_cat_id/format/3le';

export function spaceTrackConfigured(): boolean {
  return !!(process.env.SPACE_TRACK_USERNAME && process.env.SPACE_TRACK_PASSWORD);
}

async function claimRefresh(): Promise<boolean> {
  const meta = await getCollection<FullMeta>(META_COLLECTION);
  const now = new Date();
  const cutoff = new Date(now.getTime() - REFRESH_MS);
  try {
    await meta.updateOne(
      { _id: META_ID, $or: [{ lastAttemptAt: { $lt: cutoff } }, { lastAttemptAt: { $exists: false } }] } as any,
      { $set: { lastAttemptAt: now } },
      { upsert: true }
    );
    return true;
  } catch (error: any) {
    if (error?.code === 11000) return false;
    throw error;
  }
}

async function refreshSpaceTrackFullIfStale(): Promise<string> {
  if (!spaceTrackConfigured()) return 'skipped (no Space-Track account set)';
  if (!(await claimRefresh())) return 'skipped (refreshed within 2h)';
  const meta = await getCollection<FullMeta>(META_COLLECTION);
  try {
    const login = await fetch(`${ST_BASE}/ajaxauth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': CELESTRAK_USER_AGENT },
      body: new URLSearchParams({
        identity: process.env.SPACE_TRACK_USERNAME!,
        password: process.env.SPACE_TRACK_PASSWORD!,
      }).toString(),
      cache: 'no-store',
    });
    const cookie = login.headers.get('set-cookie')?.match(/chocolatechip=([^;]+)/)?.[1];
    if (!login.ok || !cookie) throw new Error(`login HTTP ${login.status}`);

    const res = await fetch(`${ST_BASE}${ST_FULL_GP}`, {
      headers: { Cookie: `chocolatechip=${cookie}`, 'User-Agent': CELESTRAK_USER_AGENT },
      cache: 'no-store',
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`GP HTTP ${res.status}`);
    const parsed = parseTleText(text).map((t) => ({
      noradId: t.noradId,
      name: t.name.replace(/^0 /, '') || `NORAD ${t.noradId}`,
      line1: t.line1,
      line2: t.line2,
    }));
    if (parsed.length < 10000) throw new Error(`parsed only ${parsed.length} objects`);

    const db = await getDb();
    await db.collection(GP_FULL_STAGING).drop().catch(() => undefined);
    const staging = db.collection<GpFullRecord>(GP_FULL_STAGING);
    for (let i = 0; i < parsed.length; i += 10000) {
      await staging.insertMany(parsed.slice(i, i + 10000), { ordered: false });
    }
    await staging.rename(GP_FULL, { dropTarget: true });
    await meta.updateOne(
      { _id: META_ID },
      { $set: { lastSuccessAt: new Date(), lastStatus: 'ok', count: parsed.length } }
    );
    return `ok (${parsed.length})`;
  } catch (error: any) {
    const status = `Space-Track full catalog refresh failed: ${error?.message || error}`;
    console.warn(`[CATALOG] ${status}; keeping last copy`);
    await meta.updateOne({ _id: META_ID }, { $set: { lastStatus: status } });
    return status;
  }
}

/** SATCAT object type to one letter: P payload, R rocket body, D debris, U unknown. */
function typeCode(objectType: string | null | undefined): 'P' | 'R' | 'D' | 'U' {
  const t = (objectType || '').toUpperCase();
  if (t.startsWith('PAY')) return 'P';
  if (t.startsWith('R/B') || t.startsWith('ROCKET')) return 'R';
  if (t.startsWith('DEB')) return 'D';
  return 'U';
}

export type CatalogRow = [noradId: string, name: string, owner: string, type: 'P' | 'R' | 'D' | 'U', line1: string, line2: string];

export interface FullCatalog {
  rows: CatalogRow[];
  counts: { total: number; byType: Record<string, number>; byOwner: Record<string, number> };
  sources: {
    activeFromCelesTrak: number;
    fromSpaceTrack: number;
    spaceTrackConfigured: boolean;
    spaceTrackStatus: string | null;
    satcatStatus: string | null;
  };
  fetchedAt: string | null;
}

let memory: { stamp: string; catalog: FullCatalog } | null = null;

export async function loadFullCatalog(): Promise<FullCatalog> {
  const [tle] = await Promise.all([
    loadTleCatalog(),
    refreshSatcatIfStale().catch((e) => console.error('[CATALOG] SATCAT refresh check failed:', e)),
    refreshSpaceTrackFullIfStale().catch((e) => console.error('[CATALOG] Space-Track refresh check failed:', e)),
  ]);

  const metaCol = await getCollection<FullMeta>(META_COLLECTION);
  const [stMeta, satMeta] = await Promise.all([metaCol.findOne({ _id: META_ID }), metaCol.findOne({ _id: 'satcat' })]);
  const stamp = [tle.fetchedAt?.getTime() ?? 0, stMeta?.lastSuccessAt?.getTime?.() ?? 0, satMeta?.lastSuccessAt?.getTime?.() ?? 0].join(':');
  if (memory && memory.stamp === stamp) return memory.catalog;

  // Start from Space-Track's full list, then let CelesTrak's active TLEs win for the same object
  const merged = new Map<string, GpFullRecord>();
  let fromSpaceTrack = 0;
  if (stMeta?.lastSuccessAt) {
    const docs = await (await getCollection<GpFullRecord>(GP_FULL)).find({}, { projection: { _id: 0 } }).toArray();
    for (const d of docs) merged.set(d.noradId, d);
    fromSpaceTrack = docs.length;
  }
  for (const [id, t] of tle.byId) merged.set(id, { noradId: id, name: t.name, line1: t.line1, line2: t.line2 });

  const satcatDocs = await (await getCollection<any>('satcat'))
    .find({}, { projection: { _id: 0, noradId: 1, owner: 1, objectType: 1, decayDate: 1 } })
    .toArray();
  const satcat = new Map<string, { owner: string | null; objectType: string | null; decayDate: string | null }>();
  for (const s of satcatDocs) satcat.set(s.noradId, s);

  const rows: CatalogRow[] = [];
  const byType: Record<string, number> = { P: 0, R: 0, D: 0, U: 0 };
  const byOwner: Record<string, number> = {};
  for (const [id, t] of merged) {
    const s = satcat.get(id);
    if (s?.decayDate) continue;
    const type = typeCode(s?.objectType);
    const owner = s?.owner || 'UNK';
    rows.push([id, t.name, owner, type, t.line1, t.line2]);
    byType[type]++;
    byOwner[owner] = (byOwner[owner] || 0) + 1;
  }
  rows.sort((a, b) => Number(a[0]) - Number(b[0]));

  const catalog: FullCatalog = {
    rows,
    counts: { total: rows.length, byType, byOwner },
    sources: {
      activeFromCelesTrak: tle.byId.size,
      fromSpaceTrack,
      spaceTrackConfigured: spaceTrackConfigured(),
      spaceTrackStatus: stMeta?.lastStatus ?? null,
      satcatStatus: satMeta?.lastStatus ?? null,
    },
    fetchedAt: tle.fetchedAt ? new Date(tle.fetchedAt).toISOString() : null,
  };
  memory = { stamp, catalog };
  return catalog;
}
