/**
 * MapView — the full-screen dark map.
 *
 * MapLibre GL draws the basemap; deck.gl draws all AIRSKY data on top of it
 * (aircraft, ships, H3 hexagons, tracks, incident markers) through a
 * `MapboxOverlay`, which keeps both in sync while panning and zooming.
 */
import { MapboxOverlay } from '@deck.gl/mapbox'
import type { Layer, PickingInfo } from '@deck.gl/core'
import { AttributionControl, Map as MapLibreMap, NavigationControl, setWorkerUrl } from 'maplibre-gl'
// MapLibre v6 loads its web worker relative to its own module URL, which breaks
// under bundlers. Hand it the worker file explicitly (Vite rewrites `?url`).
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import {
  DEFAULT_BOUNDS,
  OPENFREEMAP_DARK,
  fallbackStyle,
  tintBasemap,
} from '../lib/basemap'

setWorkerUrl(maplibreWorkerUrl)

export interface MapHandle {
  flyTo: (lon: number, lat: number, zoom?: number) => void
  fitBounds: (bounds: [[number, number], [number, number]], padding?: number) => void
}

interface Props {
  layers: Layer[]
  bounds?: [[number, number], [number, number]]
  getTooltip?: (info: PickingInfo) => string | { html: string; className?: string } | null
  onClick?: (info: PickingInfo) => void
  /** Draws a faint outline of the focus region so users see the monitored area. */
  showRegionOutline?: boolean
  interactive?: boolean
  className?: string
}

const MapView = forwardRef<MapHandle, Props>(function MapView(
  { layers, bounds = DEFAULT_BOUNDS, getTooltip, onClick, showRegionOutline = true, interactive = true, className },
  ref,
) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const overlayRef = useRef<MapboxOverlay | null>(null)
  const [basemapStatus, setBasemapStatus] = useState<'loading' | 'ok' | 'fallback'>('loading')

  useImperativeHandle(ref, () => ({
    flyTo: (lon, lat, zoom = 6.5) => mapRef.current?.flyTo({ center: [lon, lat], zoom, speed: 1.4 }),
    fitBounds: (b, padding = 60) => mapRef.current?.fitBounds(b, { padding, duration: 900 }),
  }))

  // Create the map once.
  useEffect(() => {
    if (!container.current) return
    const map = new MapLibreMap({
      container: container.current,
      style: OPENFREEMAP_DARK,
      bounds,
      fitBoundsOptions: { padding: 40 },
      attributionControl: false,
      interactive,
      dragRotate: false,
      pitchWithRotate: false,
      maxPitch: 0,
    })
    mapRef.current = map
    map.touchZoomRotate.disableRotation()
    map.addControl(
      // The OpenFreeMap style carries its own attribution (OpenFreeMap, OpenMapTiles,
      // OpenStreetMap); the fallback style carries Natural Earth's.
      new AttributionControl({ compact: true }),
      'bottom-right',
    )
    if (interactive) map.addControl(new NavigationControl({ showCompass: false }), 'top-right')

    let usedFallback = false
    const useFallback = () => {
      if (usedFallback) return
      usedFallback = true
      setBasemapStatus('fallback')
      map.setStyle(fallbackStyle(`${window.location.origin}/api/static/land`))
    }
    // If the tile server is unreachable, switch to our self-hosted land polygons.
    const timer = window.setTimeout(() => {
      if (!map.isStyleLoaded()) useFallback()
    }, 8000)
    map.on('error', (ev) => {
      const e = ev as unknown as { error?: Error }
      const msg = String(e.error?.message ?? '')
      if (!map.isStyleLoaded() && /style|Failed to fetch|NetworkError/i.test(msg)) useFallback()
    })
    map.on('style.load', () => {
      if (!usedFallback) {
        tintBasemap(map)
        setBasemapStatus('ok')
      }
      if (showRegionOutline) addRegionOutline(map, bounds)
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
