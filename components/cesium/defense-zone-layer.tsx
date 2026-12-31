'use client';

import { useEffect, useRef } from 'react';
import { CollapsibleInfoBox } from './collapsible-info-box';
import { DEFENSE_ZONES, densifyRing, outlinePieces } from '@/lib/defense-zones';

/**
 * Air defense identification zones drawn from their officially published
 * coordinates (see lib/defense-zones.ts). Only zones with an official
 * coordinate list are shown.
 */
interface DefenseZoneLayerProps {
  viewer: any;
  Cesium: any;
  visible?: boolean;
}

export function DefenseZoneLayer({ viewer, Cesium, visible = false }: DefenseZoneLayerProps) {
  const dataSourceRef = useRef<any>(null);

  useEffect(() => {
    if (!viewer || viewer.isDestroyed()) return;
    const ds = new Cesium.CustomDataSource('defense-zones');
    for (const zone of DEFENSE_ZONES) {
      const color = Cesium.Color.fromCssColorString(zone.color);
      zone.rings.forEach((ring, ri) => {
        const dense = densifyRing(ring);
        ds.entities.add({
          name: zone.name,
          polygon: {
            hierarchy: Cesium.Cartesian3.fromDegreesArray(dense.flatMap(([lat, lon]) => [lon, lat])),
            material: color.withAlpha(0.12),
            arcType: Cesium.ArcType.RHUMB,
            height: 0,
          },
        });
        for (const piece of outlinePieces(ring, ri === 0 ? zone.dashedEdges : [])) {
          ds.entities.add({
            polyline: {
              positions: Cesium.Cartesian3.fromDegreesArray(piece.points.flatMap(([lat, lon]) => [lon, lat])),
              width: 2,
              arcType: Cesium.ArcType.GEODESIC,
              material: piece.dashed
                ? new Cesium.PolylineDashMaterialProperty({ color: color.withAlpha(0.9), dashLength: 12 })
                : color.withAlpha(0.95),
            },
          });
        }
        if (ri === 0) {
          // Label near the middle of the zone's first ring
          const lat = ring.reduce((s, p) => s + p[0], 0) / ring.length;
          const lon = ring.reduce((s, p) => s + p[1], 0) / ring.length;
          ds.entities.add({
            position: Cesium.Cartesian3.fromDegrees(zone.id === 'us-alaska' ? -160 : lon, lat, 0),
            label: {
              text: zone.name,
              font: '13px sans-serif',
              fillColor: Cesium.Color.WHITE,
              outlineColor: Cesium.Color.BLACK,
              outlineWidth: 3,
              style: Cesium.LabelStyle.FILL_AND_OUTLINE,
              distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 2.5e7),
            },
          });
        }
      });
    }
    ds.show = visible;
    viewer.dataSources.add(ds);
    dataSourceRef.current = ds;
    return () => {
      if (!viewer.isDestroyed()) viewer.dataSources.remove(ds, true);
      dataSourceRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewer, Cesium]);

  useEffect(() => {
    if (dataSourceRef.current) dataSourceRef.current.show = visible;
  }, [visible]);

  if (!visible) return null;

  return (
    <div className="globe-overlay absolute bottom-4 left-[210px] z-20 w-[260px]">
      <CollapsibleInfoBox title="Air Defense Zones" subtitle={`${DEFENSE_ZONES.length} from official sources`} indicatorColor="#3b82f6">
        <div className="space-y-2 text-xs text-slate-300">
          {DEFENSE_ZONES.map((z) => (
            <div key={z.id} className="flex gap-2">
              <span className="mt-1 inline-block h-2 w-2 flex-shrink-0 rounded-full" style={{ backgroundColor: z.color }} />
              <div>
                <div className="font-medium text-white">{z.name} ({z.country})</div>
                <a href={z.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-[11px] text-slate-400 underline">
                  {z.source}
                </a>
                {z.note && <div className="text-[11px] text-slate-400">{z.note}</div>}
              </div>
            </div>
          ))}
          <p className="text-[11px] leading-snug text-slate-400">
            Only zones with an officially published coordinate list are drawn. Lines between the listed points are drawn
            straight on the chart. Canada, Japan, South Korea, Taiwan and others will be added once their official
            coordinates are confirmed.
          </p>
        </div>
      </CollapsibleInfoBox>
    </div>
  );
}
