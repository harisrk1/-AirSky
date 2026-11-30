/**
 * deck.gl layer factories. Each function turns API data into one or more layers.
 * Keeping them here (instead of inside components) makes the map easy to read:
 * MapPage just decides WHICH layers are on.
 */
import { PathStyleExtension } from '@deck.gl/extensions'
import { H3HexagonLayer } from '@deck.gl/geo-layers'
import { IconLayer, LineLayer, PathLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers'
import type { Layer } from '@deck.gl/core'
import { polygonToCells } from 'h3-js'
import type { Aircraft, Incident, JamCell, Ship, Track } from '../api/types'
import { PLANE_ICON, SHIP_ICON, SHIP_STOPPED_ICON } from './icons'
import { ALERT, CROSS, DANGER, INCIDENT_COLOR, JAM_FILL, JAM_LINE, SEA, SKY, hexToRgba, type RGBA } from './theme'

// ----------------------------------------------------------------------------
// Region grid: every H3 cell in the focus box, so we can mark unobserved areas.
// ----------------------------------------------------------------------------
const gridCache = new Map<string, string[]>()
export function regionCells(bounds: [[number, number], [number, number]], res: number): string[] {
  const key = `${bounds.flat().join(',')}:${res}`
  const hit = gridCache.get(key)
  if (hit) return hit
  const [[w, s], [e, n]] = bounds
  const cells = polygonToCells(
    [
      [s, w],
      [s, e],
      [n, e],
      [n, w],
      [s, w],
    ],
    res,
  )
  gridCache.set(key, cells)
  return cells
}

// ----------------------------------------------------------------------------
// Jamming
// ----------------------------------------------------------------------------
export function jammingLayers(cells: JamCell[], opts: { showNone: boolean }): Layer[] {
  const measured = cells.filter((c) => c.level !== 'no_data' && (opts.showNone || c.level !== 'none'))
  const sparse = cells.filter((c) => c.level === 'no_data')
  return [
    // Sparse cells are hatched by MapLibre underneath; this invisible layer only makes them hoverable.
    new H3HexagonLayer<JamCell>({
      id: 'jam-sparse',
      data: sparse,
      getHexagon: (c) => c.h3,
      filled: true,
      stroked: true,
      getFillColor: [0, 0, 0, 1],
      getLineColor: [100, 116, 139, 70],
      lineWidthMinPixels: 0.5,
      pickable: true,
    }),
    new H3HexagonLayer<JamCell>({
      id: 'jam-cells',
      data: measured,
      getHexagon: (c) => c.h3,
      extruded: false,
      filled: true,
      stroked: true,
      getFillColor: (c) => JAM_FILL[c.level],
      getLineColor: (c) => JAM_LINE[c.level],
      lineWidthMinPixels: 0.6,
      pickable: true,
      highPrecision: false,
    }),
  ]
}

/** Split the region grid into hatched "no data" groups for MapView. */
export function noDataCells(cells: JamCell[], grid: string[] | undefined): { sparse: string[]; unobserved: string[] } {
  const seen = new Set(cells.map((c) => c.h3))
  return {
    sparse: cells.filter((c) => c.level === 'no_data').map((c) => c.h3),
    unobserved: grid ? grid.filter((c) => !seen.has(c)) : [],
  }
}

/** Coverage view: where AIS ships are being received (teal) — everything else is unknown. */
export function coverageLayers(airCells: string[], seaCells: { h3: string; ships: number }[]): Layer[] {
  return [
    new H3HexagonLayer<{ h3: string; ships: number }>({
      id: 'coverage-sea',
      data: seaCells,
      getHexagon: (c) => c.h3,
      filled: true,
      stroked: true,
      getFillColor: (c) => [45, 212, 191, Math.min(90, 25 + c.ships * 6)],
      getLineColor: [45, 212, 191, 90],
      lineWidthMinPixels: 0.5,
      pickable: true,
    }),
    new H3HexagonLayer<string>({
      id: 'coverage-air',
      data: airCells,
      getHexagon: (c) => c,
      filled: false,
      stroked: true,
      getLineColor: [34, 211, 238, 70],
      lineWidthMinPixels: 0.6,
      pickable: false,
    }),
  ]
}

// ----------------------------------------------------------------------------
// Aircraft and ships
// ----------------------------------------------------------------------------
function aircraftColor(a: Aircraft): RGBA {
  if (a.emergency) return DANGER
  if (a.degraded) return ALERT
  return SKY
}

export function aircraftLayers(aircraft: Aircraft[], selected: string | null): Layer[] {
  return [
    new IconLayer<Aircraft>({
      id: 'aircraft',
      data: aircraft,
      getIcon: () => PLANE_ICON,
      getPosition: (a) => [a.lon, a.lat],
      getAngle: (a) => -(a.track ?? 0),
      getSize: (a) => (a.hex === selected ? 30 : a.ground ? 12 : 18),
      sizeUnits: 'pixels',
      getColor: (a) => (a.hex === selected ? [255, 255, 255, 255] : aircraftColor(a)),
      pickable: true,
      updateTriggers: { getSize: selected, getColor: selected },
    }),
  ]
}

function shipColor(s: Ship): RGBA {
  if (s.flagged === 'spoof') return DANGER
  if (s.flagged === 'dark') return hexToRgba('#a78bfa')
  if (s.flagged === 'rendezvous') return hexToRgba('#facc15')
  return SEA
}

export function shipLayers(ships: Ship[], selected: number | null, synthetic: boolean): Layer[] {
  const moving = (s: Ship) => (s.sog ?? 0) >= 1
  return [
    new IconLayer<Ship>({
      id: 'ships',
      data: ships,
      getIcon: (s) => (moving(s) ? SHIP_ICON : SHIP_STOPPED_ICON),
      getPosition: (s) => [s.lon, s.lat],
      getAngle: (s) => -(s.cog ?? s.heading ?? 0),
      getSize: (s) => (s.mmsi === selected ? 26 : moving(s) ? 15 : 9),
      sizeUnits: 'pixels',
      getColor: (s) => {
        const c = s.mmsi === selected ? ([255, 255, 255, 255] as RGBA) : shipColor(s)
        return synthetic && !s.flagged ? ([c[0], c[1], c[2], 200] as RGBA) : c
      },
      pickable: true,
      updateTriggers: { getSize: selected, getColor: selected },
    }),
  ]
}

// ----------------------------------------------------------------------------
// Tracks (selected aircraft / ship)
// ----------------------------------------------------------------------------
interface Segment {
  path: [number, number][]
  bad: boolean
}

/** Split a track into good/degraded segments so the moment GPS went bad stands out. */
export function trackLayers(track: Track | null): Layer[] {
  if (!track || track.points.length < 2) return []
  const segments: Segment[] = []
  let cur: Segment | null = null
  let prev: Track['points'][number] | null = null
  for (const p of track.points) {
    const bad = Boolean(p.degraded || p.flag)
    // Break the line at big time gaps or impossible jumps so we don't draw lines across the map.
    const gap = prev ? p.ts - prev.ts > 10 * 60_000 : false
    if (!cur || cur.bad !== bad || gap) {
      cur = { path: prev && !gap ? [[prev.lon, prev.lat]] : [], bad }
      segments.push(cur)
    }
    cur.path.push([p.lon, p.lat])
    prev = p
  }
  const base = track.kind === 'aircraft' ? SKY : SEA
  const firstBad = track.points.find((p) => p.degraded || p.flag)
  return [
    new PathLayer<Segment>({
      id: 'track',
      data: segments.filter((s) => s.path.length > 1),
      getPath: (s: Segment) => s.path,
      getColor: (s: Segment) => (s.bad ? ALERT : ([base[0], base[1], base[2], 200] as RGBA)),
      getWidth: (s: Segment) => (s.bad ? 3 : 2),
      widthUnits: 'pixels',
      getDashArray: (s: Segment) => (s.bad ? [4, 3] : [0, 0]),
      dashJustified: true,
      extensions: [new PathStyleExtension({ dash: true })],
      jointRounded: true,
      capRounded: true,
    } as never),
    ...(firstBad
      ? [
          new ScatterplotLayer({
            id: 'track-gps-bad',
            data: [firstBad],
            getPosition: (p: Track['points'][number]) => [p.lon, p.lat],
            getRadius: 7,
            radiusUnits: 'pixels',
            getFillColor: [0, 0, 0, 0],
            getLineColor: ALERT,
            stroked: true,
            lineWidthMinPixels: 2,
          }),
          new TextLayer({
            id: 'track-gps-bad-label',
            data: [firstBad],
            getPosition: (p: Track['points'][number]) => [p.lon, p.lat],
            getText: () => (track.kind === 'aircraft' ? 'GPS degraded' : 'anomaly'),
            getColor: ALERT,
            getSize: 11,
            getPixelOffset: [0, -16],
            fontFamily: 'JetBrains Mono, monospace',
            background: true,
            getBackgroundColor: [5, 8, 15, 220],
            backgroundPadding: [4, 2],
          }),
        ]
      : []),
  ]
}

// ----------------------------------------------------------------------------
// Incidents
// ----------------------------------------------------------------------------
export function incidentLayers(
  incidents: Incident[],
  selectedId: string | null,
  pulse: number,
  all: Incident[] = incidents,
): Layer[] {
  const color = (i: Incident, a = 255) => hexToRgba(INCIDENT_COLOR[i.type], a)
  const open = incidents.filter((i) => i.status === 'open')
  const byId = new Map(all.map((i) => [i.id, i]))
  const links = incidents
    .filter((i) => i.type === 'cross_domain')
    .flatMap((c) =>
      c.related
        .map((id) => byId.get(id))
        .filter((r): r is Incident => Boolean(r) && r!.type !== 'jamming')
        .map((r) => ({ from: [c.lon, c.lat] as [number, number], to: [r.lon, r.lat] as [number, number] })),
    )
  return [
    // Signature: fuchsia lines tie an air+sea confirmation to the ship / aircraft evidence
    new LineLayer<{ from: [number, number]; to: [number, number] }>({
      id: 'cross-links',
      data: links,
      getSourcePosition: (d) => d.from,
      getTargetPosition: (d) => d.to,
      getColor: [232, 121, 249, 150],
      getWidth: 1.5,
      widthUnits: 'pixels',
    }),
    // Selected jamming / cross-domain incident: outline its cells
    new H3HexagonLayer<string>({
      id: 'incident-cells',
      data: incidents.find((i) => i.id === selectedId)?.cells ?? [],
      getHexagon: (c) => c,
      filled: false,
      stroked: true,
      getLineColor: (() => {
        const sel = incidents.find((i) => i.id === selectedId)
        return sel ? color(sel, 230) : CROSS
      })(),
      lineWidthMinPixels: 2,
      updateTriggers: { getLineColor: selectedId },
    }),
    // Pulsing ring on open incidents
    new ScatterplotLayer<Incident>({
      id: 'incident-pulse',
      data: open,
      getPosition: (i) => [i.lon, i.lat],
      getRadius: (i) => (i.type === 'cross_domain' ? 16 : 11) + pulse * 14,
      radiusUnits: 'pixels',
      filled: false,
      stroked: true,
      getLineColor: (i) => color(i, Math.round(200 * (1 - pulse))),
      lineWidthMinPixels: 1.5,
      updateTriggers: { getRadius: pulse, getLineColor: pulse },
    }),
    new ScatterplotLayer<Incident>({
      id: 'incidents',
      data: incidents,
      getPosition: (i) => [i.lon, i.lat],
      getRadius: (i) => (i.id === selectedId ? 11 : i.type === 'cross_domain' ? 9 : 7),
      radiusUnits: 'pixels',
      getFillColor: (i) => color(i, i.status === 'open' ? 235 : 120),
      getLineColor: (i) => (i.type === 'cross_domain' ? [255, 255, 255, 255] : [5, 8, 15, 255]),
      stroked: true,
      lineWidthMinPixels: (1.5),
      pickable: true,
      updateTriggers: { getRadius: selectedId },
    }),
    new TextLayer<Incident>({
      id: 'incident-badges',
      data: incidents.filter((i) => i.type === 'cross_domain'),
      getPosition: (i) => [i.lon, i.lat],
      getText: () => 'AIR+SEA',
      getColor: CROSS,
      getSize: 10,
      getPixelOffset: [0, -18],
      fontFamily: 'JetBrains Mono, monospace',
      fontWeight: 700,
      background: true,
      getBackgroundColor: [20, 6, 28, 230],
      backgroundPadding: [4, 2],
    }),
  ]
}

export { SEA }
