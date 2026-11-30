/** Land polygons for the mini maps (fetched once from the backend and cached). */
import { getJSON } from '../api/client'

type Ring = [number, number][]
let promise: Promise<Ring[]> | null = null

export function loadLand(): Promise<Ring[]> {
  promise ??= getJSON<GeoJSON.FeatureCollection>('/api/static/land').then((fc) => {
    const rings: Ring[] = []
    for (const f of fc.features) {
      const g = f.geometry
      if (g.type === 'Polygon') rings.push(...(g.coordinates as Ring[]))
      if (g.type === 'MultiPolygon') for (const p of g.coordinates) rings.push(...(p as Ring[]))
    }
    return rings
  })
  return promise
}
