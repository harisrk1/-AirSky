/**
 * Basemap configuration.
 *
 * Primary: OpenFreeMap "dark" style — free, no API key, OpenStreetMap data via
 * OpenMapTiles. We recolour it at load time to AIRSKY's navy palette.
 *
 * Fallback: if the tile server cannot be reached (offline demo, firewall), we
 * build a tiny style ourselves from the land polygons served by the AIRSKY
 * backend, so the map still works with zero external requests.
 */
import type { Map as MapLibreMap, StyleSpecification } from 'maplibre-gl'

export const OPENFREEMAP_DARK = 'https://tiles.openfreemap.org/styles/dark'

export const BASEMAP_ATTRIBUTION =
  '<a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a> ' +
  '<a href="https://www.openmaptiles.org/" target="_blank" rel="noreferrer">© OpenMapTiles</a> ' +
  'Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>'

/** Focus region from the build plan: lat 5→40, lon 45→80. Overridden by /api/config. */
export const DEFAULT_BOUNDS: [[number, number], [number, number]] = [
  [45, 5],
  [80, 40],
]

export const PALETTE = {
  background: '#060b14',
  water: '#050a13',
  land: '#0c1626',
  boundary: '#2a4068',
  label: '#5b6f8f',
}

/** Re-paint the OpenFreeMap dark style in AIRSKY's navy tones. */
export function tintBasemap(map: MapLibreMap): void {
  const set = (layer: string, prop: string, value: unknown) => {
    if (map.getLayer(layer)) {
      try {
        map.setPaintProperty(layer, prop as never, value as never)
      } catch {
        /* property not valid for this layer type — ignore */
      }
    }
  }
  set('background', 'background-color', PALETTE.land)
  set('water', 'fill-color', PALETTE.water)
  set('waterway', 'line-color', '#0a1628')
  set('boundary_country_z0-4', 'line-color', PALETTE.boundary)
  set('boundary_country_z5-', 'line-color', PALETTE.boundary)
  set('boundary_state', 'line-color', '#15233b')
  for (const id of ['place_country_major', 'place_country_minor', 'place_country_other']) {
    set(id, 'text-color', '#7d8fb0')
    set(id, 'text-halo-color', '#05080f')
  }
  for (const id of ['place_city', 'place_city_large', 'place_town', 'water_name']) {
    set(id, 'text-color', PALETTE.label)
    set(id, 'text-halo-color', '#05080f')
  }
  // Hide busy layers that compete with the data: shaded relief and province names.
  for (const id of ['ne2_shaded', 'place_state', 'place_other', 'place_suburb', 'place_village']) {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'none')
  }
  for (const id of ['place_country_major', 'place_country_minor', 'place_country_other', 'place_city', 'place_city_large', 'place_town']) {
    set(id, 'text-opacity', 0.75)
  }
}

/** A self-contained style using only AIRSKY's own land polygons (no tile server). */
export function fallbackStyle(landUrl: string): StyleSpecification {
  return {
    version: 8,
    sources: {
      land: { type: 'geojson', data: landUrl, attribution: 'Natural Earth (public domain)' },
    },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': PALETTE.water } },
      { id: 'land', type: 'fill', source: 'land', paint: { 'fill-color': PALETTE.land } },
      {
        id: 'coast',
        type: 'line',
        source: 'land',
        paint: { 'line-color': PALETTE.boundary, 'line-width': 0.6 },
      },
    ],
  }
}
