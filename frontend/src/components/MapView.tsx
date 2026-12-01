/**
 * MapView — the full-screen dark map.
 *
 * MapLibre GL draws the basemap; deck.gl draws all AIRSKY data on top of it
 * (aircraft, ships, H3 hexagons, tracks, incident markers) through a
 * `MapboxOverlay`, which keeps both in sync while panning and zooming.
 *
 * "No data" areas are drawn by MapLibre itself with a native hatch
 * `fill-pattern`, underneath the deck.gl layers.
 */
import { MapboxOverlay } from '@deck.gl/mapbox'
import type { Layer, PickingInfo } from '@deck.gl/core'
import { AttributionControl, Map as MapLibreMap, NavigationControl, setWorkerUrl, type GeoJSONSource } from 'maplibre-gl'
// MapLibre v6 loads its web worker relative to its own module URL, which breaks
// under bundlers. Hand it the worker file explicitly (Vite rewrites `?url`).
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import { cellToBoundary } from 'h3-js'
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { landUrl } from '../api/demo'
import { DEFAULT_BOUNDS, OPENFREEMAP_DARK, fallbackStyle, tintBasemap } from '../lib/basemap'

setWorkerUrl(maplibreWorkerUrl)

// MapLibre strips its #view= hash when a map is removed (React StrictMode mounts
// twice in development), so remember the hash the page was opened with.
const INITIAL_HASH = window.location.hash

export interface MapHandle {
  flyTo: (lon: number, lat: number, zoom?: number, padding?: { left?: number; right?: number; top?: number; bottom?: number }) => void
  fitBounds: (bounds: [[number, number], [number, number]], padding?: number) => void
}

export interface HatchCells {
  /** Cells with a few aircraft but not enough to judge (stronger hatch). */
  sparse: string[]
  /** Cells nobody was observed in at all (faint hatch). */
  unobserved: string[]
}

interface Props {
  layers: Layer[]
  bounds?: [[number, number], [number, number]]
  /** Where to open the map (defaults to `bounds`, the whole focus region). */
  initialBounds?: [[number, number], [number, number]]
  hatch?: HatchCells | null
  getTooltip?: (info: PickingInfo) => string | { html: string; className?: string } | null
  onClick?: (info: PickingInfo) => void
  /** Draws a faint outline of the focus region so users see the monitored area. */
  showRegionOutline?: boolean
  interactive?: boolean
  className?: string
}

const boundaryCache = new Map<string, number[][]>()
function ring(cell: string): number[][] {
  let b = boundaryCache.get(cell)
  if (!b) {
    b = cellToBoundary(cell, true)
    boundaryCache.set(cell, b)
  }
  return b
}

function hatchGeoJSON(h: HatchCells | null | undefined): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = []
  if (h) {
    for (const [kind, cells] of [
      ['sparse', h.sparse],
      ['unobserved', h.unobserved],
    ] as const) {
      for (const c of cells) {
        features.push({ type: 'Feature', properties: { kind }, geometry: { type: 'Polygon', coordinates: [ring(c)] } })
      }
    }
  }
  return { type: 'FeatureCollection', features }
}

function hatchImage(color: [number, number, number], alpha: number): ImageData {
  const size = 12
  const data = new Uint8ClampedArray(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // diagonal stripes, 2px wide every 6px
      const on = (x + y) % 6 < 2
      const i = (y * size + x) * 4
      data[i] = color[0]
      data[i + 1] = color[1]
      data[i + 2] = color[2]
      data[i + 3] = on ? alpha : 0
    }
  }
  return new ImageData(data, size, size)
}

const MapView = forwardRef<MapHandle, Props>(function MapView(
  { layers, bounds = DEFAULT_BOUNDS, initialBounds, hatch, getTooltip, onClick, showRegionOutline = true, interactive = true, className },
  ref,
) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const overlayRef = useRef<MapboxOverlay | null>(null)
  const hatchRef = useRef<HatchCells | null | undefined>(hatch)
  const [basemapStatus, setBasemapStatus] = useState<'loading' | 'ok' | 'fallback'>('loading')
  const [styleReady, setStyleReady] = useState(0)

  useImperativeHandle(ref, () => ({
    flyTo: (lon, lat, zoom = 6.5, padding) =>
      mapRef.current?.flyTo({
        center: [lon, lat],
        zoom,
        speed: 1.4,
        padding: { left: 0, right: 0, top: 0, bottom: 0, ...padding },
      }),
    fitBounds: (b, padding = 60) => mapRef.current?.fitBounds(b, { padding, duration: 900 }),
  }))

  // Create the map once.
  useEffect(() => {
    if (!container.current) return
    // A shared link (#view=zoom/lat/lon) wins over the default region view.
    if (/view=/.test(INITIAL_HASH) && !/view=/.test(window.location.hash)) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${INITIAL_HASH}`)
    }
    const hasHash = /view=/.test(window.location.hash)
    const map = new MapLibreMap({
      container: container.current,
      style: OPENFREEMAP_DARK,
      ...(hasHash ? {} : { bounds: initialBounds ?? bounds, fitBoundsOptions: { padding: 40 } }),
      attributionControl: false,
      hash: interactive ? 'view' : false,
      interactive,
      dragRotate: false,
      pitchWithRotate: false,
      maxPitch: 0,
    })
    mapRef.current = map
    map.touchZoomRotate.disableRotation()
    // The OpenFreeMap style carries its own attribution (OpenFreeMap, OpenMapTiles,
    // OpenStreetMap); the fallback style carries Natural Earth's.
    map.addControl(new AttributionControl({ compact: true }), 'bottom-right')
    if (interactive) map.addControl(new NavigationControl({ showCompass: false }), 'top-right')

    let usedFallback = false
    const switchToFallback = () => {
      if (usedFallback) return
      usedFallback = true
      setBasemapStatus('fallback')
      map.setStyle(fallbackStyle(landUrl()))
    }
    // If the tile server is unreachable, switch to our self-hosted land polygons.
    const timer = window.setTimeout(() => {
      if (!map.isStyleLoaded()) switchToFallback()
    }, 8000)
    map.on('error', (ev) => {
      const e = ev as unknown as { error?: Error }
      const msg = String(e.error?.message ?? '')
      if (!map.isStyleLoaded() && /style|Failed to fetch|NetworkError/i.test(msg)) switchToFallback()
    })
    // Silence missing POI sprites from the basemap style.
    map.on('styleimagemissing', (e: { id: string }) => {
      if (!map.hasImage(e.id)) map.addImage(e.id, { width: 1, height: 1, data: new Uint8Array(4) })
    })
    map.on('style.load', () => {
      if (!usedFallback) {
        tintBasemap(map)
        setBasemapStatus('ok')
      }
      if (showRegionOutline) addRegionOutline(map, bounds)
      addHatchLayers(map, hatchRef.current)
      setStyleReady((n) => n + 1)
    })

    const overlay = new MapboxOverlay({ interleaved: false, layers: [] })
    overlayRef.current = overlay
    map.addControl(overlay)

    return () => {
      window.clearTimeout(timer)
      map.remove()
      mapRef.current = null
      overlayRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Push new deck.gl layers whenever they change.
  useEffect(() => {
    overlayRef.current?.setProps({
      layers,
      getTooltip: getTooltip as never,
      onClick: onClick as never,
      getCursor: ({ isHovering, isDragging }) => (isDragging ? 'grabbing' : isHovering ? 'pointer' : 'grab'),
    })
  }, [layers, getTooltip, onClick])

  // Update the hatched "no data" cells.
  useEffect(() => {
    hatchRef.current = hatch
    const src = mapRef.current?.getSource('airsky-nodata') as GeoJSONSource | undefined
    src?.setData(hatchGeoJSON(hatch))
  }, [hatch, styleReady])

  return (
    <div className={className ?? 'absolute inset-0'}>
      <div ref={container} className="h-full w-full" />
      {basemapStatus === 'fallback' && (
        <div className="label absolute bottom-2 left-1/2 -translate-x-1/2 rounded bg-ink-900/80 px-2 py-1">
          offline basemap (tile server unreachable)
        </div>
      )}
    </div>
  )
})

function addHatchLayers(map: MapLibreMap, hatch: HatchCells | null | undefined) {
  if (!map.hasImage('airsky-hatch')) map.addImage('airsky-hatch', hatchImage([148, 163, 184], 150))
  if (!map.getSource('airsky-nodata')) {
    map.addSource('airsky-nodata', { type: 'geojson', data: hatchGeoJSON(hatch) })
  }
  if (!map.getLayer('airsky-nodata-unobserved')) {
    map.addLayer({
      id: 'airsky-nodata-unobserved',
      type: 'fill',
      source: 'airsky-nodata',
      filter: ['==', ['get', 'kind'], 'unobserved'],
      paint: { 'fill-pattern': 'airsky-hatch', 'fill-opacity': 0.16 },
    })
    map.addLayer({
      id: 'airsky-nodata-sparse',
      type: 'fill',
      source: 'airsky-nodata',
      filter: ['==', ['get', 'kind'], 'sparse'],
      paint: { 'fill-pattern': 'airsky-hatch', 'fill-opacity': 0.75 },
    })
  }
}

function addRegionOutline(map: MapLibreMap, b: [[number, number], [number, number]]) {
  const [[w, s], [e, n]] = b
  if (map.getSource('airsky-region')) return
  map.addSource('airsky-region', {
    type: 'geojson',
    data: {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]],
      },
    },
  })
  map.addLayer({
    id: 'airsky-region',
    type: 'line',
    source: 'airsky-region',
    paint: { 'line-color': '#22d3ee', 'line-opacity': 0.25, 'line-width': 1, 'line-dasharray': [4, 4] },
  })
}

export default MapView
