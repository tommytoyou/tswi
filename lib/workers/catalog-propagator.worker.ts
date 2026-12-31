/// <reference lib="webworker" />
import * as satellite from 'satellite.js';

/**
 * Propagates the whole catalog off the main thread.
 * In:  { type: 'init', tles: [line1, line2][] }  then  { type: 'tick', time: ms }
 * Out: { type: 'positions', time, positions: Float64Array }  (x, y, z in metres,
 *      Earth fixed; NaN where an orbit could not be propagated)
 */
let satrecs: (satellite.SatRec | null)[] = [];

self.onmessage = (event: MessageEvent) => {
  const msg = event.data;
  if (msg.type === 'init') {
    satrecs = (msg.tles as [string, string][]).map(([l1, l2]) => {
      try {
        return satellite.twoline2satrec(l1, l2);
      } catch {
        return null;
      }
    });
    (self as any).postMessage({ type: 'ready', count: satrecs.length });
    return;
  }
  if (msg.type === 'tick') {
    const date = new Date(msg.time);
    const gmst = satellite.gstime(date);
    const out = new Float64Array(satrecs.length * 3);
    for (let i = 0; i < satrecs.length; i++) {
      const rec = satrecs[i];
      let ok = false;
      if (rec) {
        try {
          const pv = satellite.propagate(rec, date);
          const p = pv && pv.position;
          if (p && typeof p !== 'boolean') {
            const ecf = satellite.eciToEcf(p as satellite.EciVec3<number>, gmst);
            if (Number.isFinite(ecf.x)) {
              out[i * 3] = ecf.x * 1000;
              out[i * 3 + 1] = ecf.y * 1000;
              out[i * 3 + 2] = ecf.z * 1000;
              ok = true;
            }
          }
        } catch {
          /* decayed or bad elements */
        }
      }
      if (!ok) out[i * 3] = out[i * 3 + 1] = out[i * 3 + 2] = NaN;
    }
    (self as any).postMessage({ type: 'positions', time: msg.time, positions: out }, [out.buffer]);
  }
};
