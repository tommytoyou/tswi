import { getCollection } from '@/lib/db';
import { parseNoaaTime } from '@/lib/noaa-rtsw';
import { sendViaResend } from '@/lib/notifications';

/**
 * Data feed health: for each upstream feed, the newest data timestamp, its age,
 * and OK / STALE / DOWN.
 *
 * - DOWN:  the feed could not be read (HTTP error, network error, unparseable,
 *          no timestamp, or a stored catalog that has never been refreshed).
 * - STALE: readable, but the newest data is older than the feed's threshold.
 * - OK:    otherwise.
 *
 * NOAA feeds are checked at the source (the same URLs the app's routes use).
 * A NOAA probe that throws or returns no timestamp is retried up to 2 more
 * times, 5 seconds apart, before the feed is reported DOWN: NOAA briefly serves
 * empty files (e.g. the GloTEC index is [] while it is rewritten).
 * The TLE catalog and SATCAT are checked by their last successful refresh in
 * MongoDB, since only the throttled refresh jobs may contact CelesTrak; those
 * probes are not retried.
 *
 * Email alerts (notifyFeedHealthChanges) add two more guards against flapping:
 * - A feed is emailed only after 2 consecutive non-OK checks (the cron runs
 *   every 5 minutes, so about 10 minutes of real outage).
 * - An alerted feed counts as recovered only after it has been OK continuously
 *   for 30 minutes. Until then no new email is sent for it.
 * - Each feed is emailed at most once per 24 hours, even across recoveries.
 * - A feed is claimed in MongoDB (atomic update) before the email is sent, so
 *   overlapping cron runs cannot both email the same feed.
 */

export type FeedStatus = 'OK' | 'STALE' | 'DOWN';

export interface FeedThreshold {
  label: string;
  /** Age after which the feed is STALE, in minutes */
  staleAfterMinutes: number;
  /** The feed's real update cadence, for reference */
  cadence: string;
  /** What "newest data timestamp" means for this feed */
  timestampBasis: string;
}

const SWPC = 'https://services.swpc.noaa.gov';

/** All staleness thresholds, in one place. */
export const FEED_THRESHOLDS = {
  solar_wind_mag: {
    label: 'Solar wind magnetic field (RTSW)',
    staleAfterMinutes: 30,
    cadence: '1 minute',
    timestampBasis: 'newest time_tag',
  },
  solar_wind_plasma: {
    label: 'Solar wind plasma (RTSW)',
    staleAfterMinutes: 30,
    cadence: '1 minute',
    timestampBasis: 'newest time_tag',
  },
  xray_flux: {
    label: 'GOES X-ray flux',
    staleAfterMinutes: 30,
    cadence: '1 minute',
    timestampBasis: 'newest time_tag',
  },
  proton_flux: {
    label: 'GOES integral proton flux',
    staleAfterMinutes: 30,
    cadence: '5 minutes',
    timestampBasis: 'newest time_tag',
  },
  kp_1min: {
    label: 'Kp index (1-minute estimate)',
    staleAfterMinutes: 30,
    cadence: '1 minute',
    timestampBasis: 'newest time_tag',
  },
  kp_3hour: {
    label: 'Kp index (3-hour planetary)',
    staleAfterMinutes: 4 * 60,
    cadence: '3 hours',
    timestampBasis: 'end of newest 3-hour interval (time_tag + 3 h)',
  },
  dst: {
    label: 'Dst index (Kyoto)',
    staleAfterMinutes: 3 * 60,
    cadence: '1 hour',
    timestampBasis: 'newest time_tag',
  },
  tec: {
    label: 'GloTEC total electron content',
    staleAfterMinutes: 60,
    cadence: '10 minutes',
    timestampBasis: 'newest file time_tag in the GloTEC index',
  },
  aurora: {
    label: 'OVATION aurora',
    staleAfterMinutes: 60,
    cadence: '5 minutes',
    timestampBasis: 'Observation Time',
  },
  solar_events: {
    label: 'SWPC solar events',
    staleAfterMinutes: 60,
    cadence: 'regenerated every few minutes',
    timestampBasis: 'HTTP Last-Modified (event times reflect solar activity, not feed freshness)',
  },
  tle_catalog: {
    label: 'TLE catalog (CelesTrak)',
    staleAfterMinutes: 6 * 60,
    cadence: '2 hours',
    timestampBasis: 'last successful catalog refresh',
  },
  satcat: {
    label: 'SATCAT (CelesTrak)',
    staleAfterMinutes: 48 * 60,
    cadence: '24 hours',
    timestampBasis: 'last successful SATCAT refresh',
  },
} as const satisfies Record<string, FeedThreshold>;

export type FeedId = keyof typeof FEED_THRESHOLDS;

export interface FeedHealth {
  id: FeedId;
  label: string;
  status: FeedStatus;
  newest: string | null;
  ageMinutes: number | null;
  staleAfterMinutes: number;
  error?: string;
}

export interface FeedHealthReport {
  overall: 'NOMINAL' | 'DEGRADED';
  checkedAt: string;
  feeds: FeedHealth[];
  thresholds: typeof FEED_THRESHOLDS;
}

const FETCH_TIMEOUT_MS = 15000;

async function fetchJson(path: string): Promise<{ json: any; lastModified: string | null }> {
  const response = await fetch(`${SWPC}${path}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const lastModified = response.headers.get('last-modified');
  return { json: await response.json(), lastModified };
}

/** Newest time_tag across an array of objects (or legacy array-of-arrays). */
function newestTimeTag(rows: unknown, field = 'time_tag'): Date | null {
  if (!Array.isArray(rows)) return null;
  let newest: number | null = null;
  for (const row of rows) {
    const tag = Array.isArray(row) ? row[0] : (row as any)?.[field];
    if (typeof tag !== 'string' || tag === field) continue;
    const t = parseNoaaTime(tag).getTime();
    if (Number.isFinite(t) && (newest === null || t > newest)) newest = t;
  }
  return newest === null ? null : new Date(newest);
}

type Probe = () => Promise<Date | null>;

const swpcTimeTag = (path: string): Probe => async () => newestTimeTag((await fetchJson(path)).json);

const PROBES: Record<FeedId, Probe> = {
  solar_wind_mag: swpcTimeTag('/json/rtsw/rtsw_mag_1m.json'),
  solar_wind_plasma: swpcTimeTag('/json/rtsw/rtsw_wind_1m.json'),
  xray_flux: swpcTimeTag('/json/goes/primary/xrays-6-hour.json'),
  proton_flux: swpcTimeTag('/json/goes/primary/integral-protons-1-day.json'),
  kp_1min: swpcTimeTag('/json/planetary_k_index_1m.json'),
  kp_3hour: async () => {
    const start = newestTimeTag((await fetchJson('/products/noaa-planetary-k-index.json')).json);
    return start ? new Date(start.getTime() + 3 * 60 * 60 * 1000) : null;
  },
  dst: swpcTimeTag('/products/kyoto-dst.json'),
  tec: swpcTimeTag('/products/glotec/geojson_2d_urt.json'),
  aurora: async () => {
    const obs = (await fetchJson('/json/ovation_aurora_latest.json')).json?.['Observation Time'];
    return typeof obs === 'string' ? parseNoaaTime(obs) : null;
  },
  solar_events: async () => {
    const { json, lastModified } = await fetchJson('/json/edited_events.json');
    if (!Array.isArray(json)) throw new Error('unexpected response shape');
    return lastModified ? new Date(lastModified) : null;
  },
  tle_catalog: () => lastRefreshSuccess('celestrak'),
  satcat: () => lastRefreshSuccess('satcat'),
};

async function lastRefreshSuccess(metaId: string): Promise<Date | null> {
  const meta = await getCollection<{ _id: string; lastSuccessAt?: Date }>('tle_catalog_meta');
  const doc = await meta.findOne({ _id: metaId });
  return doc?.lastSuccessAt ? new Date(doc.lastSuccessAt) : null;
}

/** Feeds whose probes read MongoDB rather than NOAA; these are not retried. */
const NO_RETRY: ReadonlySet<FeedId> = new Set<FeedId>(['tle_catalog', 'satcat']);
const PROBE_RETRIES = 2;
const PROBE_RETRY_DELAY_MS = 5000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Run a feed's probe. NOAA probes that throw or return no timestamp are retried
 * up to PROBE_RETRIES more times, PROBE_RETRY_DELAY_MS apart; the last failure
 * (thrown error or null) is what the caller sees.
 */
async function runProbe(id: FeedId): Promise<Date | null> {
  const attempts = NO_RETRY.has(id) ? 1 : 1 + PROBE_RETRIES;
  for (let attempt = 1; ; attempt++) {
    const isLast = attempt >= attempts;
    try {
      const newest = await PROBES[id]();
      if ((newest && !isNaN(newest.getTime())) || isLast) return newest;
    } catch (error) {
      if (isLast) throw error;
    }
    await sleep(PROBE_RETRY_DELAY_MS);
  }
}

async function checkFeed(id: FeedId, now: number): Promise<FeedHealth> {
  const { label, staleAfterMinutes } = FEED_THRESHOLDS[id];
  const base = { id, label, staleAfterMinutes };
  try {
    const newest = await runProbe(id);
    if (!newest || isNaN(newest.getTime())) {
      return { ...base, status: 'DOWN', newest: null, ageMinutes: null, error: 'no timestamp in data' };
    }
    const ageMinutes = Math.max(0, Math.round(((now - newest.getTime()) / 60000) * 10) / 10);
    return {
      ...base,
      status: ageMinutes > staleAfterMinutes ? 'STALE' : 'OK',
      newest: newest.toISOString(),
      ageMinutes,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ...base, status: 'DOWN', newest: null, ageMinutes: null, error: message };
  }
}

export async function checkFeedHealth(): Promise<FeedHealthReport> {
  const now = Date.now();
  const ids = Object.keys(FEED_THRESHOLDS) as FeedId[];
  const feeds = await Promise.all(ids.map((id) => checkFeed(id, now)));
  return {
    overall: feeds.some((f) => f.status !== 'OK') ? 'DEGRADED' : 'NOMINAL',
    checkedAt: new Date(now).toISOString(),
    feeds,
    thresholds: FEED_THRESHOLDS,
  };
}

// ---------------------------------------------------------------------------
// Email notification: one email per feed per outage, state in MongoDB.
// A feed is emailed after FAILURES_BEFORE_ALERT consecutive non-OK checks and
// counts as recovered after RECOVERY_HOLD_MS of continuous OK.
// ---------------------------------------------------------------------------

const ALERT_TO = 'tom@iamtomerickson.com';
const ALERT_FROM = 'TSWI Feed Monitor <deepspace@tswi.us>';
const STATE_COLLECTION = 'feed_health_state';
const FAILURES_BEFORE_ALERT = 2;
const RECOVERY_HOLD_MS = 30 * 60 * 1000;
/** At most one email per feed in this window, even across recoveries */
const EMAIL_COOLDOWN_MS = 24 * 60 * 60 * 1000;
/** After a failed send, wait this long before the feed may be emailed again */
const SEND_RETRY_MS = 60 * 60 * 1000;

interface FeedAlertState {
  _id: FeedId;
  /** true while an outage email has been sent and the feed has not recovered */
  alerted: boolean;
  /** status from the most recent check */
  status: FeedStatus;
  /** non-OK checks in a row; reset to 0 by an OK check */
  consecutiveFailures: number;
  /** start of the current run of OK checks; null while the feed is non-OK */
  okSince: Date | null;
  alertedAt?: Date;
  recoveredAt?: Date;
  /** no email for this feed before this time; not cleared by recovery */
  nextEmailAllowedAt?: Date;
  updatedAt: Date;
}

export function formatAge(minutes: number | null): string {
  if (minutes === null) return 'unknown age';
  if (minutes < 120) return `${Math.round(minutes)} min`;
  if (minutes < 48 * 60) return `${(minutes / 60).toFixed(1)} h`;
  return `${(minutes / 1440).toFixed(1)} days`;
}

/**
 * Email once when a feed has been STALE or DOWN for FAILURES_BEFORE_ALERT
 * consecutive checks. The feed is not emailed again until it has been OK
 * continuously for RECOVERY_HOLD_MS. Every run records each feed's
 * consecutiveFailures and okSince. Returns the ids emailed and recovered.
 */
export async function notifyFeedHealthChanges(report: FeedHealthReport): Promise<{
  emailed: FeedId[];
  recovered: FeedId[];
  errors: string[];
}> {
  const collection = await getCollection<FeedAlertState>(STATE_COLLECTION);
  const states = new Map((await collection.find({}).toArray()).map((s) => [s._id, s]));
  const now = new Date();
  const emailed: FeedId[] = [];
  const recovered: FeedId[] = [];
  const errors: string[] = [];

  const candidates: FeedHealth[] = [];
  for (const feed of report.feeds) {
    const prev = states.get(feed.id);
    const ok = feed.status === 'OK';
    const consecutiveFailures = ok ? 0 : (prev?.consecutiveFailures ?? 0) + 1;
    const okSince = ok ? (prev?.okSince ? new Date(prev.okSince) : now) : null;

    const update: Partial<FeedAlertState> = { status: feed.status, consecutiveFailures, okSince, updatedAt: now };
    if (!prev) update.alerted = false;

    if (ok && prev?.alerted && okSince && now.getTime() - okSince.getTime() >= RECOVERY_HOLD_MS) {
      update.alerted = false;
      update.recoveredAt = now;
      recovered.push(feed.id);
    } else if (
      !ok &&
      !prev?.alerted &&
      consecutiveFailures >= FAILURES_BEFORE_ALERT &&
      (!prev?.nextEmailAllowedAt || now.getTime() >= new Date(prev.nextEmailAllowedAt).getTime())
    ) {
      candidates.push(feed);
    }

    await collection.updateOne({ _id: feed.id }, { $set: update }, { upsert: true });
  }

  // Claim each candidate before sending. The filter makes this atomic, so a
  // concurrent run that already claimed the feed leaves modifiedCount at 0.
  const newlyFailing: FeedHealth[] = [];
  for (const feed of candidates) {
    const claim = await collection.updateOne(
      {
        _id: feed.id,
        alerted: { $ne: true },
        $or: [{ nextEmailAllowedAt: { $exists: false } }, { nextEmailAllowedAt: { $lte: now } }],
      },
      {
        $set: {
          alerted: true,
          alertedAt: now,
          nextEmailAllowedAt: new Date(now.getTime() + EMAIL_COOLDOWN_MS),
          updatedAt: now,
        },
      }
    );
    if (claim.modifiedCount === 1) newlyFailing.push(feed);
  }

  if (newlyFailing.length === 0) return { emailed, recovered, errors };

  // One email covering every feed that went STALE or DOWN since the last run
  const describe = (f: FeedHealth) => {
    const age = f.newest ? `newest data ${formatAge(f.ageMinutes)} old (${f.newest})` : 'no data';
    return `${f.label}: ${f.status}, ${age}; stale after ${formatAge(f.staleAfterMinutes)}${f.error ? `; error: ${f.error}` : ''}`;
  };
  const subject =
    newlyFailing.length === 1
      ? `[TSWI] ${newlyFailing[0].label} is ${newlyFailing[0].status} (${newlyFailing[0].newest ? formatAge(newlyFailing[0].ageMinutes) + ' old' : 'no data'})`
      : `[TSWI] ${newlyFailing.length} data feeds degraded`;
  const lines = newlyFailing.map(describe);
  const footer = `Checked at ${report.checkedAt}. No further email for these feeds until they recover, and never more than one per feed in 24 hours.`;
  const text = `${lines.join('\n')}\n\n${footer}`;
  const html = `<ul>${lines.map((l) => `<li>${escapeHtml(l)}</li>`).join('')}</ul><p style="color:#666">${footer}</p>`;

  const result = await sendViaResend({ to: ALERT_TO, from: ALERT_FROM, subject, html, text });
  if (!result.ok) {
    // Release the claim, but hold off an hour before trying this feed again
    await collection.updateMany(
      { _id: { $in: newlyFailing.map((f) => f.id) } },
      { $set: { alerted: false, nextEmailAllowedAt: new Date(now.getTime() + SEND_RETRY_MS), updatedAt: now } }
    );
    errors.push(`feed health email: ${result.error}`);
    return { emailed, recovered, errors };
  }

  for (const feed of newlyFailing) emailed.push(feed.id);

  return { emailed, recovered, errors };
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
