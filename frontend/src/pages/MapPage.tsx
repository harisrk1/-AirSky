import type { PickingInfo } from '@deck.gl/core'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  Aircraft,
  CoverageResponse,
  Entity,
  Incident,
  JamCell,
  JammingResponse,
  Ship,
  Track,
} from '../api/types'
import AlertFeed from '../components/AlertFeed'
import DetailPanel from '../components/DetailPanel'
import IncidentCard from '../components/IncidentCard'
import LayerPanel, { type LayerKey, type LayerState } from '../components/LayerPanel'
import MapView, { type MapHandle } from '../components/MapView'
import StatsPanel from '../components/StatsPanel'
import StatusOverlay from '../components/StatusOverlay'
import Timeline from '../components/Timeline'
import TopBar from '../components/TopBar'
import { useFetch } from '../hooks/useFetch'
import { useLive } from '../hooks/useLive'
import { useStatus } from '../hooks/useStatus'
import { SHORTCUTS, useHotkeys } from '../hooks/useHotkeys'
import { useTimeline } from '../hooks/useTimeline'
import { DEMO, demoDataset } from '../api/demo'
import { fmtAlt, fmtPct, fmtTime, num } from '../lib/format'
import {
  aircraftLayers,
  coverageLayers,
  incidentLayers,
  jammingLayers,
  noDataCells,
  regionCells,
  shipLayers,
  trackLayers,
} from '../lib/layers'
import { feedAt, isOnMapAt, jumpTarget } from '../lib/incidents'
import { INCIDENT_LABEL } from '../lib/theme'

type Bounds = [[number, number], [number, number]]
type Selection = { kind: 'incident'; id: string } | { kind: 'aircraft'; id: string } | { kind: 'ship'; id: number } | null

export default function MapPage() {
  const { status: polledStatus, config, offline } = useStatus()
  const liveFeed = useLive(true)
  const status = liveFeed.status && polledStatus && liveFeed.status.now > polledStatus.now ? liveFeed.status : polledStatus
  const tl = useTimeline(status)
  const mapRef = useRef<MapHandle>(null)
  const [layers, setLayers] = useState<LayerState>({ sky: true, sea: true, jamming: true, incidents: true, coverage: false })
  const [jamWindow, setJamWindow] = useState<'15m' | '24h'>('15m')
  const [leftCollapsed, setLeftCollapsed] = useState(() => window.innerWidth < 640)
  const [feedCollapsed, setFeedCollapsed] = useState(() => window.innerWidth < 640)
  const [selection, setSelection] = useState<Selection>(null)
  const [statsOpen, setStatsOpen] = useState(false)

  const bounds: Bounds | undefined = config
    ? [
        [config.bbox_lon_min, config.bbox_lat_min],
        [config.bbox_lon_max, config.bbox_lat_max],
      ]
    : undefined
  const isReplay = status?.mode === 'replay'
  const useWs = tl.live && !isReplay && liveFeed.connected

  // ---------------------------------------------------------------- data --
  const cursor = tl.cursor
  const tAir = cursor ? Math.floor(cursor / 5000) * 5000 : undefined
  const tJam = cursor ? Math.floor(cursor / 60000) * 60000 : undefined
  const jamSpan = jamWindow === '24h' ? 86400_000 : (config?.jam_window_minutes ?? 15) * 60_000

  const airRest = useFetch<{ aircraft: Aircraft[] }>(
    '/api/aircraft',
    { at: tAir, window: isReplay ? 300 : status?.mode === 'live' ? 180 : 60 },
    { enabled: Boolean(tAir) && layers.sky && !useWs },
  )
  const shipRest = useFetch<{ ships: Ship[] }>(
    '/api/ships',
    { at: tAir ? Math.floor(tAir / 15000) * 15000 : undefined, window: 1800 },
    { enabled: Boolean(tAir) && layers.sea && !useWs },
  )
  const jamRest = useFetch<JammingResponse>(
    '/api/jamming',
    { start: tJam ? tJam - jamSpan : undefined, end: tJam },
    { enabled: Boolean(tJam) && layers.jamming && !(useWs && jamWindow === '15m' && liveFeed.jamming), debounceMs: 250 },
  )
  const coverage = useFetch<CoverageResponse>(
    '/api/coverage',
    { start: tJam ? tJam - 3600_000 : undefined, end: tJam },
    { enabled: Boolean(tJam) && layers.coverage, debounceMs: 400 },
  )

  const aircraft = useMemo(
    () => (useWs && liveFeed.snapshot ? liveFeed.snapshot.aircraft : (airRest.data?.aircraft ?? [])),
    [useWs, liveFeed.snapshot, airRest.data],
  )
  const ships = useMemo(
    () => (useWs && liveFeed.snapshot ? liveFeed.snapshot.ships : (shipRest.data?.ships ?? [])),
    [useWs, liveFeed.snapshot, shipRest.data],
  )
  const seaSynthetic = Boolean(status?.sources.find((src) => src.domain === 'sea')?.synthetic)
  const jamCells: JamCell[] | null =
    useWs && jamWindow === '15m' && liveFeed.jamming ? liveFeed.jamming.cells : (jamRest.data?.cells ?? null)
  const jamCounts = useMemo(() => {
    if (!jamCells) return undefined
    const c = { none: 0, low: 0, medium: 0, high: 0, no_data: 0 }
    for (const x of jamCells) c[x.level]++
    return c
  }, [jamCells])

  // Incidents: everything in the data range, refreshed periodically and merged with pushed events.
  const range = tl.range
  const incRest = useFetch<{ incidents: Incident[] }>(
    '/api/incidents',
    {
      start: range ? Math.max(range[0], range[1] - 7.9 * 86400_000) : undefined,
      end: range ? range[1] + 60_000 : undefined,
      limit: 2000,
    },
    { enabled: Boolean(range), refreshMs: isReplay ? undefined : 30_000, debounceMs: 500 },
  )
  const incidents = useMemo(() => {
    const byId = new Map<string, Incident>()
    for (const i of incRest.data?.incidents ?? []) byId.set(i.id, i)
    for (const ev of liveFeed.events) byId.set(ev.incident.id, ev.incident)
    return [...byId.values()]
  }, [incRest.data, liveFeed.events])

  // Incidents visible on the map at the cursor: active now, or ended within the last 30 min.
  const mapIncidents = useMemo(() => {
    return incidents.filter((i) => isOnMapAt(i, cursor))
  }, [incidents, cursor])

  const selectedIncident = selection?.kind === 'incident' ? incidents.find((i) => i.id === selection.id) ?? null : null

  // Shareable links: /?incident=<id> opens the map on that incident at its moment in time.
  const [initialIncident] = useState(() => new URLSearchParams(window.location.search).get('incident'))
  const deepLink = useRef<string | null>(initialIncident)
  // Static demo of the simulated world: open straight on the signature "air & sea" incident.
  const demoAutoOpen = useRef(DEMO && demoDataset() === 'sim' && !initialIncident)
  useEffect(() => {
    if (!demoAutoOpen.current) return
    const cross = incidents.find((i) => i.type === 'cross_domain')
    if (cross) {
      demoAutoOpen.current = false
      deepLink.current = cross.id
    }
  }, [incidents])

  // Selected aircraft / ship track (6 h before the cursor)
  const trackPath =
    selection?.kind === 'aircraft'
      ? `/api/track/aircraft/${selection.id}`
      : selection?.kind === 'ship'
        ? `/api/track/ship/${selection.id}`
        : null
  const trackEnd = cursor ? Math.ceil(cursor / 60000) * 60000 : undefined
  const track = useFetch<Track>(
    trackPath,
    { start: trackEnd ? trackEnd - 6 * 3600_000 : undefined, end: trackEnd },
    { enabled: Boolean(trackPath && trackEnd), debounceMs: 300 },
  )

  // ------------------------------------------------------------ animation --
  const [pulse, setPulse] = useState(0)
  useEffect(() => {
    if (!layers.incidents) return
    let raf = 0
    let last = 0
    const tick = (t: number) => {
      if (t - last > 66) {
        setPulse((t % 1600) / 1600)
        last = t
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [layers.incidents])

  // --------------------------------------------------------------- layers --
  const grid = useMemo(
    () => (bounds && config ? regionCells(bounds, config.h3_resolution) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [config],
  )

  const baseLayers = useMemo(() => {
    const out = []
    if (layers.coverage && coverage.data) out.push(...coverageLayers(coverage.data.air, coverage.data.sea))
    if (layers.jamming && jamCells) out.push(...jammingLayers(jamCells, { showNone: true }))
    if (track.data && selection && selection.kind !== 'incident') out.push(...trackLayers(track.data))
    if (layers.sea) out.push(...shipLayers(ships, selection?.kind === 'ship' ? selection.id : null, seaSynthetic))
    if (layers.sky) out.push(...aircraftLayers(aircraft, selection?.kind === 'aircraft' ? selection.id : null))
    return out
  }, [layers, coverage.data, jamCells, track.data, selection, ships, aircraft, seaSynthetic])

  const deckLayers = useMemo(
    () =>
      layers.incidents
        ? [...baseLayers, ...incidentLayers(mapIncidents, selectedIncident?.id ?? null, pulse, incidents)]
        : baseLayers,
    [baseLayers, layers.incidents, mapIncidents, selectedIncident, pulse, incidents],
  )

  const hatch = useMemo(() => {
    if (layers.coverage && coverage.data) {
      const seen = new Set([...coverage.data.air, ...coverage.data.sea.map((c) => c.h3)])
      return { sparse: [], unobserved: (grid ?? []).filter((c) => !seen.has(c)) }
    }
    return layers.jamming && jamCells ? noDataCells(jamCells, grid) : null
  }, [layers.jamming, layers.coverage, coverage.data, jamCells, grid])

  // ------------------------------------------------------------- actions --
  const toggle = useCallback((k: LayerKey) => setLayers((l) => ({ ...l, [k]: !l[k] })), [])

  const selectIncident = useCallback(
    (i: Incident) => {
      setSelection({ kind: 'incident', id: i.id })
      // Keep the target visible next to the card + feed on wide screens.
      const wide = window.innerWidth >= 1024
      mapRef.current?.flyTo(i.lon, i.lat, i.type === 'jamming' || i.type === 'cross_domain' ? 6.3 : 7.5, {
        right: wide ? 760 : 0,
        left: wide ? 240 : 0,
        bottom: wide ? 0 : Math.round(window.innerHeight * 0.45),
      })
      // In history, jump the timeline to the incident so the map shows it.
      const jump = jumpTarget(i, cursor)
      if (jump !== null) tl.setCursor(jump)
    },
    [cursor, tl],
  )

  useEffect(() => {
    const id = deepLink.current
    if (!id || !incidents.length) return
    const target = incidents.find((i) => i.id === id)
    if (target) {
      deepLink.current = null
      selectIncident(target)
    }
  }, [incidents, selectIncident])

  // Keep the URL in sync with the selected incident (so it can be copied from the address bar too).
  useEffect(() => {
    const url = new URL(window.location.href)
    if (selection?.kind === 'incident') url.searchParams.set('incident', selection.id)
    else if (!deepLink.current) url.searchParams.delete('incident')
    window.history.replaceState(null, '', url.toString())
  }, [selection])

  const selectEntity = useCallback((e: Entity) => {
    if (e.kind === 'aircraft') setSelection({ kind: 'aircraft', id: String(e.id) })
    else setSelection({ kind: 'ship', id: Number(e.id) })
  }, [])

  const onMapClick = useCallback(
    (info: PickingInfo) => {
      const o = info.object as Record<string, unknown> | undefined
      const id = info.layer?.id
      if (!o || !id) return
      if (id === 'aircraft') setSelection({ kind: 'aircraft', id: String(o.hex) })
      else if (id === 'ships') setSelection({ kind: 'ship', id: Number(o.mmsi) })
      else if (id === 'incidents') selectIncident(o as unknown as Incident)
    },
    [selectIncident],
  )

  const tooltip = useCallback((info: PickingInfo) => {
    const o = info.object as Record<string, unknown> | undefined
    if (!o) return null
    const box = (html: string) => ({ html: `<div class="font-mono text-[11px] leading-snug">${html}</div>`, className: 'deck-tooltip' })
    switch (info.layer?.id) {
      case 'aircraft': {
        const a = o as unknown as Aircraft
        return box(`<div class="text-sky font-bold">${a.callsign || a.hex.toUpperCase()}</div>
          <div>${a.type || '—'} · ${fmtAlt(a.alt, a.ground)} · ${num(a.gs, 0, ' kt')}</div>
          <div class="${a.degraded ? 'text-amber-400' : 'text-slate-400'}">NIC ${a.nic ?? '—'} · NACp ${a.nac_p ?? '—'}${a.degraded ? ' · GPS degraded' : ''}</div>
          ${a.emergency ? `<div class="text-red-400 font-bold">SQUAWK ${a.squawk}</div>` : ''}`)
      }
      case 'ships': {
        const s = o as unknown as Ship
        return box(`<div class="text-teal-300 font-bold">${s.name}</div>
          <div>${s.type_label} · ${num(s.sog, 1, ' kn')} · MMSI ${s.mmsi}</div>
          <div class="text-slate-400">last report ${fmtTime(s.ts)}</div>
          ${s.flagged ? `<div class="text-red-400">flagged: ${s.flagged}</div>` : ''}`)
      }
      case 'jam-cells':
      case 'jam-sparse': {
        const c = o as unknown as JamCell
        return box(`<div class="font-bold">${c.level === 'no_data' ? 'Too few aircraft to judge' : `GPS interference: ${c.level}`}</div>
          <div>${c.degraded} of ${c.total} aircraft degraded (${fmtPct(c.ratio)})</div>`)
      }
      case 'incidents': {
        const i = o as unknown as Incident
        return box(`<div class="font-bold">${INCIDENT_LABEL[i.type]}</div><div>${i.title}</div>`)
      }
      case 'coverage-sea':
        return box(`AIS coverage: ${(o as { ships: number }).ships} ships heard`)
      default:
        return null
    }
  }, [])

  const showDetail = selection?.kind === 'aircraft' || selection?.kind === 'ship'

  // ------------------------------------------------------------ keyboard --
  const [helpOpen, setHelpOpen] = useState(false)
  const stepIncident = (dir: 1 | -1) => {
    const feed = feedAt(incidents, cursor, 'all')
    if (!feed.length) return
    const idx = selectedIncident ? feed.findIndex((i) => i.id === selectedIncident.id) : -1
    const next = feed[Math.min(feed.length - 1, Math.max(0, idx + dir))] ?? feed[0]
    selectIncident(next)
  }
  const step = (ms: number) => {
    if (cursor === null || !range) return
    tl.setCursor(Math.min(range[1], Math.max(range[0], cursor + ms)))
  }
  const LAYER_KEYS: LayerKey[] = ['sky', 'sea', 'jamming', 'incidents', 'coverage']
  useHotkeys({
    ' ': () => tl.togglePlay(),
    ArrowLeft: () => step(-5 * 60_000),
    ArrowRight: () => step(5 * 60_000),
    'shift+ArrowLeft': () => step(-3600_000),
    'shift+ArrowRight': () => step(3600_000),
    l: () => !isReplay && tl.goLive(),
    j: () => stepIncident(1),
    k: () => stepIncident(-1),
    Escape: () => (helpOpen ? setHelpOpen(false) : setSelection(null)),
    '?': () => setHelpOpen((o) => !o),
    'shift+?': () => setHelpOpen((o) => !o),
    ...Object.fromEntries(LAYER_KEYS.map((k, n) => [String(n + 1), () => toggle(k)])),
  })

  return (
    <div className="relative h-full w-full overflow-hidden">
      <MapView
        ref={mapRef}
        layers={deckLayers}
        bounds={bounds}
        // the real-day demo opens on the Gulf, where the interference was
        initialBounds={DEMO && demoDataset() === 'real' ? [[51.5, 21.8], [61.5, 28.2]] : undefined}
        hatch={hatch}
        getTooltip={tooltip}
        onClick={onMapClick}
      />

      <div className="pointer-events-none absolute inset-x-0 top-0 z-20 p-2 sm:p-3">
        <TopBar status={status} offline={offline} cursor={tl.cursor} live={tl.live && !isReplay} onHelp={() => setHelpOpen(true)} />
      </div>

      {/* Left column: layers + stats */}
      <div className="pointer-events-none absolute bottom-24 left-2 top-[124px] z-10 flex flex-col gap-2 sm:left-3 sm:top-[76px]">
        <LayerPanel
          layers={layers}
          onToggle={toggle}
          counts={{
            sky: aircraft.length,
            sea: ships.length,
            jamming: jamCounts ? jamCounts.high + jamCounts.medium : undefined,
            incidents: mapIncidents.length,
          }}
          jamWindow={jamWindow}
          onJamWindow={setJamWindow}
          jamCounts={jamCounts}
          collapsed={leftCollapsed}
          onCollapse={() => setLeftCollapsed((c) => !c)}
        />
        <StatsPanel
          open={statsOpen}
          onToggle={() => setStatsOpen((o) => !o)}
          cursor={cursor}
          range={range}
          incidents={incidents}
          onSelectIncident={selectIncident}
        />
      </div>

      {/* Right column: alert feed, with the incident card / detail panel beside it */}
      <div className="pointer-events-none absolute bottom-24 right-2 top-[124px] z-10 flex flex-col-reverse items-end gap-2 sm:right-3 sm:top-[76px] lg:flex-row lg:items-start">
        {(selectedIncident || showDetail) && (
          <div className="pointer-events-none flex max-h-[60vh] w-[calc(100vw-1rem)] sm:w-auto lg:max-h-full">
            {selectedIncident && (
              <IncidentCard
                incident={selectedIncident}
                cursor={cursor}
                onClose={() => setSelection(null)}
                onSelectEntity={selectEntity}
                onSelectIncident={(id) => {
                  const r = incidents.find((x) => x.id === id)
                  if (r) selectIncident(r)
                }}
              />
            )}
            {showDetail && (
              <DetailPanel
                track={track.data}
                loading={track.loading}
                nicThreshold={config?.jam_nic_threshold ?? 7}
                nacpThreshold={config?.jam_nacp_threshold ?? 8}
                onClose={() => setSelection(null)}
              />
            )}
          </div>
        )}
        <div className="pointer-events-none flex max-h-full w-[calc(100vw-1rem)] sm:w-auto">
          <AlertFeed
            incidents={incidents}
            cursor={cursor}
            selectedId={selectedIncident?.id ?? null}
            onSelect={selectIncident}
            collapsed={feedCollapsed}
            onCollapse={() => setFeedCollapsed((c) => !c)}
          />
        </div>
      </div>

      <StatusOverlay status={status} offline={offline} />

      {helpOpen && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-ink-950/60 p-4" onClick={() => setHelpOpen(false)}>
          <div className="panel max-w-sm px-5 py-4" onClick={(e) => e.stopPropagation()}>
            <div className="label mb-3">Keyboard shortcuts</div>
            <table className="text-sm">
              <tbody>
                {SHORTCUTS.map(([k, what]) => (
                  <tr key={k}>
                    <td className="py-1 pr-4">
                      <kbd className="rounded border border-ink-500 bg-ink-800 px-1.5 py-0.5 font-mono text-[11px] text-sky">{k}</kbd>
                    </td>
                    <td className="text-slate-300">{what}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}


      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 p-2 sm:p-3">
        <Timeline tl={tl} mode={status?.mode} incidents={incidents} onPickIncident={selectIncident} />
      </div>
    </div>
  )
}
