/**
 * Air defense identification zones with officially published boundaries.
 *
 * Only zones whose coordinates come from the government's own published text
 * are listed. Each boundary was checked against two copies of its source.
 * Points are [latitude, longitude] in decimal degrees (west and south
 * negative), converted from the degrees and minutes in the source.
 *
 * Not yet included (no official coordinate list found so far): Japan, South Korea, Taiwan and others. Add a zone here only with its
 * official source.
 */

export type LatLon = [number, number];

export interface DefenseZone {
  id: string;
  name: string;
  country: string;
  /** CSS colour for fill and outline */
  color: string;
  /** Closed rings; the last point joins back to the first */
  rings: LatLon[][];
  /**
   * Edges drawn dashed because the source defines them by something other
   * than straight lines between points (a coastline or territorial sea limit).
   * Index i means the edge from point i to point i + 1 (wrapping) in ring 0.
   */
  dashedEdges?: number[];
  source: string;
  sourceUrl: string;
  note?: string;
}

const dm = (deg: number, min: number, sec = 0) => deg + min / 60 + sec / 3600;

export const DEFENSE_ZONES: DefenseZone[] = [
  {
    id: 'us-contiguous',
    name: 'Contiguous U.S. ADIZ',
    country: 'United States',
    color: '#3b82f6',
    // 14 CFR 99.43. The text runs along the U.S./Mexico border westward and
    // then back eastward, which encloses no area, so the zone is drawn as its
    // Atlantic/Gulf part and its Pacific part.
    rings: [
      [
        [dm(43, 15), -dm(65, 55)], [dm(44, 21), -dm(67, 16)], [dm(43, 10), -dm(69, 40)], [dm(41, 5), -dm(69, 40)],
        [dm(40, 32), -dm(72, 15)], [dm(39, 55), -dm(73, 0)], [dm(39, 38), -dm(73, 0)], [dm(39, 36), -dm(73, 40)],
        [dm(37, 0), -dm(75, 30)], [dm(36, 10), -dm(75, 10)], [dm(35, 10), -dm(75, 10)], [dm(32, 0), -dm(80, 30)],
        [dm(30, 30), -dm(81, 0)], [dm(26, 40), -dm(79, 40)], [dm(25, 0), -dm(80, 5)], [dm(24, 25), -dm(81, 15)],
        [dm(24, 20), -dm(81, 45)], [dm(24, 30), -dm(82, 6)], [dm(24, 41), -dm(82, 6)], [dm(24, 43), -dm(82, 0)],
        [dm(25, 0), -dm(81, 30)], [dm(25, 10), -dm(81, 23)], [dm(25, 35), -dm(81, 30)], [dm(26, 15), -dm(82, 20)],
        [dm(27, 50), -dm(83, 5)], [dm(28, 55), -dm(83, 30)], [dm(29, 42), -dm(84, 0)], [dm(29, 20), -dm(85, 0)],
        [dm(30, 0), -dm(87, 10)], [dm(30, 0), -dm(88, 30)], [dm(28, 45), -dm(88, 55)], [dm(28, 45), -dm(90, 0)],
        [dm(29, 25), -dm(94, 0)], [dm(28, 20), -dm(96, 0)], [dm(27, 30), -dm(97, 0)], [dm(26, 0), -dm(97, 0)],
        [dm(26, 0), -dm(95, 0)], [dm(26, 30), -dm(95, 0)], [dm(26, 30), -dm(84, 0)], [dm(24, 0), -dm(83, 0)],
        [dm(24, 0), -dm(79, 25)], [dm(25, 40), -dm(79, 25)], [dm(27, 30), -dm(78, 50)], [dm(30, 45), -dm(74, 0)],
        [dm(39, 30), -dm(63, 45)], [dm(43, 0), -dm(65, 48)],
      ],
      [
        [dm(32, 32, 3), -dm(117, 7, 25)], [dm(32, 30), -dm(117, 25)], [dm(32, 35), -dm(118, 30)], [dm(33, 5), -dm(119, 45)],
        [dm(33, 55), -dm(120, 40)], [dm(34, 50), -dm(121, 10)], [dm(38, 50), -dm(124, 0)], [dm(40, 0), -dm(124, 35)],
        [dm(40, 25), -dm(124, 40)], [dm(42, 50), -dm(124, 50)], [dm(46, 15), -dm(124, 30)], [dm(48, 30), -dm(125, 0)],
        [dm(48, 20), -dm(128, 0)], [dm(48, 20), -dm(132, 0)], [dm(37, 42), -dm(130, 40)], [dm(29, 0), -dm(124, 0)],
        [dm(30, 45), -dm(120, 50)], [dm(32, 0), -dm(118, 24)], [dm(32, 30), -dm(117, 20)],
      ],
    ],
    source: '14 CFR 99.43 (FAA), checked against eCFR and Cornell LII copies',
    sourceUrl: 'https://www.ecfr.gov/current/title-14/chapter-I/subchapter-F/part-99/subpart-B/section-99.43',
  },
  {
    id: 'us-alaska',
    name: 'Alaska ADIZ',
    country: 'United States',
    color: '#60a5fa',
    rings: [
      [
        [dm(54, 0), -dm(136, 0)], [dm(56, 57), -dm(144, 0)], [dm(57, 0), -dm(145, 0)], [dm(53, 0), -dm(158, 0)],
        [dm(50, 0), -dm(169, 0)], [dm(50, 0), -180], [dm(50, 0), 170], [dm(53, 0), 170], [dm(60, 0), -180],
        [dm(65, 0), -dm(169, 0)], [dm(75, 0), -dm(169, 0)], [dm(75, 0), -dm(141, 0)], [dm(69, 50), -dm(141, 0)],
        [dm(71, 18), -dm(156, 44)], [dm(68, 40), -dm(167, 10)], [dm(67, 0), -dm(165, 0)], [dm(65, 40), -dm(168, 15)],
        [dm(63, 45), -dm(165, 30)], [dm(61, 20), -dm(166, 40)], [dm(59, 0), -dm(163, 0)], [dm(54, 0), -dm(163, 0)],
        [dm(56, 30), -dm(154, 0)], [dm(59, 20), -dm(146, 0)], [dm(59, 30), -dm(140, 0)], [dm(57, 0), -dm(136, 0)],
        [dm(54, 35), -dm(133, 0)],
      ],
    ],
    source: '14 CFR 99.45 (FAA), checked against eCFR and Cornell LII copies',
    sourceUrl: 'https://www.ecfr.gov/current/title-14/chapter-I/subchapter-F/part-99/subpart-B/section-99.45',
  },
  {
    id: 'canada',
    name: 'Canadian ADIZ (CADIZ)',
    country: 'Canada',
    color: '#f43f5e',
    // NAV CANADA: North and East part (points 1 to 39) and West part (points 41 to 49)
    rings: [
      [
        [dm(72, 0), -dm(66, 40)], [dm(75, 0), -dm(73, 16, 18)], [dm(76, 41, 24), -dm(75, 0)], [dm(77, 30), -dm(74, 46)],
        [dm(78, 25), -dm(73, 46)], [dm(78, 48, 30), -dm(73, 0)], [dm(79, 39), -dm(69, 20)], [dm(80, 0), -dm(69, 0)],
        [dm(80, 25), -dm(68, 20)], [dm(80, 45), -dm(67, 7)], [dm(80, 49, 12), -dm(66, 29)], [dm(80, 49, 48), -dm(66, 26, 18)],
        [dm(80, 50, 30), -dm(66, 16)], [dm(81, 18, 12), -dm(64, 11)], [dm(81, 52), -dm(62, 10)], [dm(82, 13), -dm(60, 0)],
        [dm(86, 0), -dm(60, 0)], [dm(86, 0), -dm(80, 0)], [dm(75, 0), -dm(130, 0)], [dm(75, 0), -dm(141, 0)],
        [dm(69, 50), -dm(141, 0)], [dm(69, 50), -dm(66, 48, 21)], [dm(64, 0), -dm(67, 0)], [dm(59, 34), -dm(63, 23)],
        [dm(55, 45), -dm(59, 41)], [dm(54, 37), -dm(56, 44)], [dm(53, 31), -dm(55, 22)], [dm(50, 40), -dm(55, 22)],
        [dm(49, 20), -dm(53, 7)], [dm(47, 40), -dm(52, 23)], [dm(46, 30), -dm(52, 53)], [dm(46, 0), -dm(58, 0)],
        [dm(43, 15), -dm(65, 55)], [dm(39, 30), -dm(63, 45)], [dm(45, 0), -dm(48, 0)], [dm(48, 0), -dm(47, 0)],
        [dm(58, 0), -dm(55, 0)], [dm(61, 0), -dm(57, 0)], [dm(65, 0), -dm(57, 45)],
      ],
      [
        [dm(54, 35), -dm(133, 0)], [dm(54, 0), -dm(136, 0)], [dm(52, 0), -dm(135, 0)], [dm(48, 20), -dm(132, 0)],
        [dm(48, 20), -dm(128, 0)], [dm(48, 30), -dm(125, 0)], [dm(51, 0), -dm(129, 45)], [dm(52, 42), -dm(132, 30)],
        [dm(53, 49), -dm(133, 0)],
      ],
    ],
    source: 'NAV CANADA, CADIZ boundary revision effective May 24, 2018 (read twice)',
    sourceUrl: 'https://www.navcanada.ca/en/spa-2018-adiz-en.pdf',
  },
  {
    id: 'china-ecs',
    name: 'East China Sea ADIZ',
    country: 'China',
    color: '#ef4444',
    rings: [
      [
        [dm(33, 11), dm(121, 47)], [dm(33, 11), dm(125, 0)], [dm(31, 0), dm(128, 20)],
        [dm(25, 38), dm(125, 0)], [dm(24, 45), dm(123, 0)], [dm(26, 44), dm(120, 58)],
      ],
    ],
    dashedEdges: [5],
    source: 'Announcement of the Government of the PRC, Nov 23, 2013 (six points)',
    sourceUrl: 'https://africa.chinadaily.com.cn/china/2013-11/23/content_17126580.htm',
    note: 'The west side follows China\'s territorial sea limit, drawn here as a dashed straight line.',
  },
];

/**
 * Points along one edge from a toward b, straight in latitude and longitude
 * (as on a chart), every `stepDeg`, so long edges and "along the parallel"
 * edges follow the parallel instead of bowing toward the pole. Longitude is
 * unwrapped so an edge across the 180° meridian takes the short way.
 * Includes a, excludes b.
 */
function densifyEdge(a: LatLon, b: LatLon, stepDeg: number): LatLon[] {
  const [lat1, lon1] = a;
  let dLon = b[1] - lon1;
  if (dLon > 180) dLon -= 360;
  if (dLon < -180) dLon += 360;
  const dLat = b[0] - lat1;
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(dLon), Math.abs(dLat)) / stepDeg));
  const out: LatLon[] = [];
  for (let k = 0; k < n; k++) {
    const t = k / n;
    let lon = lon1 + dLon * t;
    if (lon > 180) lon -= 360;
    if (lon < -180) lon += 360;
    out.push([lat1 + dLat * t, lon]);
  }
  return out;
}

/** The whole closed ring, densified. */
export function densifyRing(ring: LatLon[], stepDeg = 0.5): LatLon[] {
  return ring.flatMap((p, i) => densifyEdge(p, ring[(i + 1) % ring.length], stepDeg));
}

/**
 * Outline pieces of a ring: runs of solid edges, and each dashed edge on its
 * own. Each piece is a list of points including both ends.
 */
export function outlinePieces(ring: LatLon[], dashed: number[] = [], stepDeg = 0.5): { dashed: boolean; points: LatLon[] }[] {
  const pieces: { dashed: boolean; points: LatLon[] }[] = [];
  const n = ring.length;
  // Start the walk just after a dashed edge so a solid run is not split at index 0
  const start = dashed.length ? (dashed[0] + 1) % n : 0;
  let current: { dashed: boolean; points: LatLon[] } | null = null;
  for (let k = 0; k < n; k++) {
    const i = (start + k) % n;
    const a = ring[i];
    const b = ring[(i + 1) % n];
    const isDashed = dashed.includes(i);
    if (!current || current.dashed !== isDashed || isDashed) {
      if (current) pieces.push(current);
      current = { dashed: isDashed, points: [] };
    }
    current.points.push(...densifyEdge(a, b, stepDeg));
    if (isDashed || k === n - 1 || dashed.includes((i + 1) % n)) current.points.push(b);
  }
  if (current) pieces.push(current);
  return pieces.filter((p) => p.points.length >= 2);
}
