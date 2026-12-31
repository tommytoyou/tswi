'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { CollapsibleInfoBox } from './collapsible-info-box';

/**
 * Full catalog layer: every tracked object TSWI has orbit data for, drawn as
 * one batch of points and moved once a second. Orbits are worked out in a
 * background worker so the page stays smooth with tens of thousands of
 * objects. Counts by country and by kind come straight from the catalog, so
 * they are exact for the data loaded, not samples.
 */

interface CatalogLayerProps {
  viewer: any;
  Cesium: any;
  visible?: boolean;
}

type TypeCode = 'P' | 'R' | 'D' | 'U';
type Row = [string, string, string, TypeCode, string, string];

interface CatalogResponse {
  success: boolean;
  rows: Row[];
  counts: { total: number; byType: Record<TypeCode, number>; byOwner: Record<string, number> };
  sources: {
    activeFromCelesTrak: number;
    fromSpaceTrack: number;
    spaceTrackConfigured: boolean;
    spaceTrackStatus: string | null;
  };
  fetchedAt: string | null;
}

const TYPE_NAMES: Record<TypeCode, string> = { P: 'Satellites', R: 'Rocket bodies', D: 'Debris', U: 'Unknown' };
const TYPE_COLORS: Record<TypeCode, string> = { P: '#22c55e', R: '#eab308', D: '#94a3b8', U: '#a855f7' };

// SATCAT owner codes for the countries and groups most often asked about
const OWNER_NAMES: Record<string, string> = {
  US: 'United States',
  PRC: 'China',
  CIS: 'Russia (CIS)',
  UK: 'United Kingdom',
  JPN: 'Japan',
  IND: 'India',
  FR: 'France',
  GER: 'Germany',
  ESA: 'European Space Agency',
  CA: 'Canada',
  SKOR: 'South Korea',
  NKOR: 'North Korea',
  IRAN: 'Iran',
  ISRA: 'Israel',
  IT: 'Italy',
  AUS: 'Australia',
  ISS: 'International Space Station',
  UNK: 'Owner not listed',
};
const OWNER_COLORS: Record<string, string> = { US: '#3b82f6', PRC: '#ef4444', CIS: '#f97316', UK: '#06b6d4', JPN: '#ec4899', IND: '#facc15' };

const ownerName = (code: string) => OWNER_NAMES[code] ? `${OWNER_NAMES[code]} (${code})` : code;
const fmt = (n: number) => n.toLocaleString('en-US');

export function CatalogLayer({ viewer, Cesium, visible = true }: CatalogLayerProps) {
  const [data, setData] = useState<CatalogResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [owner, setOwner] = useState<string>('ALL');
  const [types, setTypes] = useState<Record<TypeCode, boolean>>({ P: true, R: true, D: true, U: true });
  const [colorBy, setColorBy] = useState<'type' | 'owner'>('type');
  const [drawn, setDrawn] = useState(0);
  const [selected, setSelected] = useState<{ row: Row; altKm: number } | null>(null);

  const collectionRef = useRef<any>(null);
  const positionsRef = useRef<Float64Array | null>(null);
  const filterRef = useRef({ owner, types, visible });
  filterRef.current = { owner, types, visible };

  // Load the catalog once
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/satellites/catalog', { signal: controller.signal })
      .then((r) => r.json())
      .then((json: CatalogResponse) => {
        if (!json.success) throw new Error('Catalog unavailable');
        setData(json);
      })
      .catch((e) => {
        if (e.name !== 'AbortError') setError(e.message || 'Catalog unavailable');
      });
    return () => controller.abort();
  }, []);

  // Build the points and start the worker
  useEffect(() => {
    if (!data || !viewer || viewer.isDestroyed()) return;
    const collection = viewer.scene.primitives.add(new Cesium.PointPrimitiveCollection());
    collectionRef.current = collection;
    for (let i = 0; i < data.rows.length; i++) {
      const t = data.rows[i][3];
      collection.add({
        id: i,
        position: Cesium.Cartesian3.ZERO,
        pixelSize: t === 'P' ? 3 : 2,
        color: Cesium.Color.fromCssColorString(TYPE_COLORS[t]),
        show: false,
      });
    }

    const worker = new Worker(new URL('../../lib/workers/catalog-propagator.worker.ts', import.meta.url));
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const scratch = new Cesium.Cartesian3();

    const tick = () => {
      if (stopped) return;
      if (!filterRef.current.visible) {
        timer = setTimeout(tick, 1000);
        return;
      }
      worker.postMessage({ type: 'tick', time: Cesium.JulianDate.toDate(viewer.clock.currentTime).getTime(), sent: performance.now() });
    };

    worker.onmessage = (event) => {
      const msg = event.data;
      if (msg.type === 'ready') return tick();
      if (msg.type !== 'positions' || stopped || viewer.isDestroyed()) return;
      const started = performance.now();
      const pos: Float64Array = msg.positions;
      positionsRef.current = pos;
      const { owner: o, types: ty } = filterRef.current;
      let count = 0;
      for (let i = 0; i < data.rows.length; i++) {
        const p = collection.get(i);
        const x = pos[i * 3];
        if (Number.isNaN(x)) {
          p.show = false;
          continue;
        }
        scratch.x = x;
        scratch.y = pos[i * 3 + 1];
        scratch.z = pos[i * 3 + 2];
        p.position = scratch;
        const row = data.rows[i];
        const show = ty[row[3]] && (o === 'ALL' || row[2] === o);
        p.show = show;
        if (show) count++;
      }
      setDrawn(count);
      const elapsed = performance.now() - started;
      timer = setTimeout(tick, Math.max(0, 1000 - elapsed));
    };
    worker.postMessage({ type: 'init', tles: data.rows.map((r) => [r[4], r[5]]) });

    // Click a point to see what it is
    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction((click: any) => {
      const picked = viewer.scene.pick(click.position);
      if (picked && picked.collection === collection && typeof picked.id === 'number') {
        const i = picked.id;
        const pos = positionsRef.current;
        let altKm = NaN;
        if (pos) {
          const carto = Cesium.Cartographic.fromCartesian(new Cesium.Cartesian3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]));
          if (carto) altKm = carto.height / 1000;
        }
        setSelected({ row: data.rows[i], altKm });
      }
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      worker.terminate();
      handler.destroy();
      if (!viewer.isDestroyed()) viewer.scene.primitives.remove(collection);
      collectionRef.current = null;
    };
  }, [data, viewer, Cesium]);

  // Show or hide the layer
  useEffect(() => {
    if (collectionRef.current) collectionRef.current.show = visible;
  }, [visible, data]);

  // Recolour when the colour mode changes
  useEffect(() => {
    const collection = collectionRef.current;
    if (!collection || !data) return;
    for (let i = 0; i < data.rows.length; i++) {
      const row = data.rows[i];
      const css = colorBy === 'type' ? TYPE_COLORS[row[3]] : OWNER_COLORS[row[2]] || '#e5e7eb';
      collection.get(i).color = Cesium.Color.fromCssColorString(css);
    }
  }, [colorBy, data, Cesium]);

  const owners = useMemo(() => {
    if (!data) return [];
    return Object.entries(data.counts.byOwner).sort((a, b) => b[1] - a[1]);
  }, [data]);

  // Exact counts for the current filter, from the catalog itself
  const filtered = useMemo(() => {
    const byType: Record<TypeCode, number> = { P: 0, R: 0, D: 0, U: 0 };
    if (!data) return { total: 0, byType };
    let total = 0;
    for (const r of data.rows) {
      if (owner !== 'ALL' && r[2] !== owner) continue;
      byType[r[3]]++;
      if (types[r[3]]) total++;
    }
    return { total, byType };
  }, [data, owner, types]);

  if (!visible) return null;

  const subtitle = data ? `${fmt(filtered.total)} objects` : error ? 'Unavailable' : 'Loading…';

  return (
    <div className="globe-overlay absolute bottom-4 right-[210px] z-20 w-[260px]">
      <CollapsibleInfoBox title="Tracked Objects" subtitle={subtitle} indicatorColor="#22c55e" defaultCollapsed={true}>
        {error && <p className="text-xs text-red-300">{error}</p>}
        {data && (
          <div className="space-y-3 text-xs text-slate-300">
            <label className="block">
              <span className="text-slate-400">Country or owner</span>
              <select
                value={owner}
                onChange={(e) => setOwner(e.target.value)}
                className="mt-1 w-full rounded border border-slate-600 bg-slate-800 p-1 text-slate-200"
              >
                <option value="ALL">All ({fmt(data.counts.total)})</option>
                {owners.map(([code, n]) => (
                  <option key={code} value={code}>
                    {ownerName(code)}: {fmt(n)}
                  </option>
                ))}
              </select>
            </label>

            <div className="space-y-1">
              {(Object.keys(TYPE_NAMES) as TypeCode[]).map((t) => (
                <label key={t} className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={types[t]}
                    onChange={(e) => setTypes({ ...types, [t]: e.target.checked })}
                    className="h-3.5 w-3.5"
                  />
                  <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: TYPE_COLORS[t] }} />
                  <span className="flex-1">{TYPE_NAMES[t]}</span>
                  <span className="tabular-nums text-slate-200">{fmt(filtered.byType[t])}</span>
                </label>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <span className="text-slate-400">Colour by</span>
              <button
                onClick={() => setColorBy('type')}
                className={`rounded px-2 py-0.5 ${colorBy === 'type' ? 'bg-slate-600 text-white' : 'bg-slate-800'}`}
              >
                Kind
              </button>
              <button
                onClick={() => setColorBy('owner')}
                className={`rounded px-2 py-0.5 ${colorBy === 'owner' ? 'bg-slate-600 text-white' : 'bg-slate-800'}`}
              >
                Country
              </button>
            </div>
            {colorBy === 'owner' && (
              <p className="text-[11px] text-slate-400">
                Blue US, red China, orange Russia, cyan UK, pink Japan, yellow India, white others.
              </p>
            )}

            <p className="tabular-nums">
              On the globe now: {fmt(drawn)}
              {drawn < filtered.total && drawn > 0 && (
                <span className="text-slate-400"> ({fmt(filtered.total - drawn)} could not be placed from their orbit data)</span>
              )}
            </p>

            {selected && (
              <div className="rounded border border-slate-700 bg-slate-800/60 p-2">
                <div className="font-semibold text-white">{selected.row[1]}</div>
                <div>NORAD {selected.row[0]} · {TYPE_NAMES[selected.row[3]]}</div>
                <div>{ownerName(selected.row[2])}</div>
                {Number.isFinite(selected.altKm) && <div>Altitude {fmt(Math.round(selected.altKm))} km</div>}
              </div>
            )}

            <p className="text-[11px] leading-snug text-slate-400">
              Source: CelesTrak ({fmt(data.sources.activeFromCelesTrak)} active satellites)
              {data.sources.fromSpaceTrack > 0
                ? `, Space-Track full catalog (${fmt(data.sources.fromSpaceTrack)} objects incl. debris and rocket bodies)`
                : '. Debris and rocket bodies appear once the server has a Space-Track account set.'}{' '}
              Owners from CelesTrak SATCAT.
              {data.fetchedAt && ` Orbit data from ${new Date(data.fetchedAt).toISOString().slice(0, 16).replace('T', ' ')} UTC.`}
            </p>
          </div>
        )}
      </CollapsibleInfoBox>
    </div>
  );
}
