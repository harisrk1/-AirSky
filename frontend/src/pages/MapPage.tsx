import type { PickingInfo } from '@deck.gl/core'
import { useCallback, useMemo, useRef, useState } from 'react'
import type { Aircraft, JamCell, JammingResponse } from '../api/types'
import LayerPanel, { type LayerKey, type LayerState } from '../components/LayerPanel'
import MapView, { type MapHandle } from '../components/MapView'
import Timeline from '../components/Timeline'
import TopBar from '../components/TopBar'
import { useFetch } from '../hooks/useFetch'
import { useStatus } from '../hooks/useStatus'
import { useTimeline } from '../hooks/useTimeline'
import { fmtAlt, fmtPct, num } from '../lib/format'
import { aircraftLayers, jammingLayers, noDataCells, regionCells } from '../lib/layers'

type Bounds = [[number, number], [number, number]]

export default function MapPage() {
  const { status, config, offline } = useStatus()
  const tl = useTimeline(status)
  const mapRef = useRef<MapHandle>(null)
  const [layers, setLayers] = useState<LayerState>({ sky: true, sea: true, jamming: true, incidents: true, coverage: false })
  const [jamWindow, setJamWindow] = useState<'15m' | '24h'>('15m')
  const [panelCollapsed, setPanelCollapsed] = useState(false)

  const bounds: Bounds | undefined = config
    ? [
        [config.bbox_lon_min, config.bbox_lat_min],
        [config.bbox_lon_max, config.bbox_lat_max],
      ]
    : undefined

  // Round the cursor so we don't refetch on every animation frame.
  const cursor = tl.cursor
  const tAir = cursor ? Math.floor(cursor / 5000) * 5000 : undefined
  const tJam = cursor ? Math.floor(cursor / 60000) * 60000 : undefined
  const jamSpan = jamWindow === '24h' ? 86400_000 : (config?.jam_window_minutes ?? 15) * 60_000

  const air = useFetch<{ aircraft: Aircraft[] }>(
    '/api/aircraft',
    { at: tAir, window: status?.mode === 'replay' ? 300 : 120 },
    { enabled: Boolean(tAir) && layers.sky },
  )
  const jam = useFetch<JammingResponse>(
    '/api/jamming',
    { start: tJam ? tJam - jamSpan : undefined, end: tJam },
    { enabled: Boolean(tJam) && layers.jamming, debounceMs: 250 },
  )

  const grid = useMemo(() => (bounds && config ? regionCells(bounds, config.h3_resolution) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [config])

  const deckLayers = useMemo(() => {
    const out = []
    if (layers.jamming && jam.data) out.push(...jammingLayers(jam.data.cells, { showNone: true }))
    if (layers.sky && air.data) out.push(...aircraftLayers(air.data.aircraft, null))
    return out
  }, [layers, jam.data, air.data])

  const hatch = useMemo(
    () => (layers.jamming && jam.data ? noDataCells(jam.data.cells, grid) : null),
    [layers.jamming, jam.data, grid],
  )

  const toggle = useCallback((k: LayerKey) => setLayers((l) => ({ ...l, [k]: !l[k] })), [])

  const tooltip = useCallback((info: PickingInfo) => {
    const o = info.object as Record<string, unknown> | undefined
    if (!o) return null
    if (info.layer?.id === 'aircraft') {
      const a = o as unknown as Aircraft
      return {
        html: `<div class="font-mono text-[11px] leading-snug">
          <div class="text-sky font-bold">${a.callsign || a.hex.toUpperCase()}</div>
          <div>${a.type || '—'} · ${fmtAlt(a.alt, a.ground)} · ${num(a.gs, 0, ' kt')}</div>
          <div class="${a.degraded ? 'text-amber-400' : 'text-slate-400'}">NIC ${a.nic ?? '—'} · NACp ${a.nac_p ?? '—'}${a.degraded ? ' · GPS degraded' : ''}</div>
        </div>`,
        className: 'deck-tooltip',
      }
    }
    if (info.layer?.id === 'jam-cells' || info.layer?.id === 'jam-sparse') {
      const c = o as unknown as JamCell
      return {
        html: `<div class="font-mono text-[11px] leading-snug">
          <div class="font-bold">${c.level === 'no_data' ? 'Not enough aircraft' : `GPS interference: ${c.level}`}</div>
          <div>${c.degraded} of ${c.total} aircraft degraded (${fmtPct(c.ratio)})</div>
        </div>`,
        className: 'deck-tooltip',
      }
    }
    return null
  }, [])

  return (
    <div className="relative h-full w-full overflow-hidden">
      <MapView ref={mapRef} layers={deckLayers} bounds={bounds} hatch={hatch} getTooltip={tooltip} />

      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 p-2 sm:p-3">
        <TopBar status={status} offline={offline} cursor={tl.cursor} live={tl.live} />
      </div>

      <div className="pointer-events-none absolute left-2 top-20 z-10 sm:left-3 sm:top-[76px]">
        <LayerPanel
          layers={layers}
          onToggle={toggle}
          counts={{ sky: air.data?.aircraft.length, jamming: jam.data ? jam.data.counts.high + jam.data.counts.medium : undefined }}
          jamWindow={jamWindow}
          onJamWindow={setJamWindow}
          jamCounts={jam.data?.counts}
          collapsed={panelCollapsed}
          onCollapse={() => setPanelCollapsed((c) => !c)}
        />
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 p-2 sm:p-3">
        <Timeline tl={tl} mode={status?.mode} incidents={[]} onPickIncident={() => {}} />
      </div>
    </div>
  )
}
