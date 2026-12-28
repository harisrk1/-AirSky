import { haversineKm } from './geo'

/**
 * The 3D page's data: one compact file per dataset, written by scripts/export_demo.py (`_globe`).
 * Positions are hundredths of a degree, altitudes flight levels, times 10-second units after t0.
 */

export interface Facts {
  aircraft: number
  positions: number
  episodes: number
  spoofing: number
  longest: { id: string; min: number; area: string; lat: number; lon: number } | null
  jump: { id: string; nm: number; kt: number; callsign: string | null; start: number } | null
}

export interface GlobeIncident {
  id: string
  type: 'jamming' | 'spoof_air' | 'spoof_sea' | 'cross_domain' | 'emergency' | 'dark_ship' | 'rendezvous'
  start: number
  end: number
  lat: number
  lon: number
  conf: number
  title: string
  area: string
  summary: string
  to?: [number, number]
  nm?: number
  kt?: number
  n?: number
  ids?: string[]
  cells?: number[]
  ships?: number
  aircraft?: number
  km?: number
  hex?: string
  near?: [string, number][]
  mmsi?: number
  silent_s?: number
  back?: [number, number]
  pair?: [string, string]
  min?: number
}

export interface JamFrame {
  /** hot cells: [cell, total, degraded, level(1-3)] repeated */
  i: number[]
  /** measured, nothing degraded */
  c: number[]
  /** fewer than 3 aircraft: no data */
  n: number[]
}

/** The datasets: the story's real night, the newest published real day (refreshed daily), the simulation. */
export type DsName = 'real' | 'latest' | 'sim'

export interface GlobeFile {
  v: number
  ds: DsName
  t0: number
  tu: number
  step: number
  n: number
  synthetic: boolean
  facts: Facts
  cells: string[]
  /** per cell: lat*1000, lon*1000, bearing to first corner *10, corner distance km*10 */
  geo: number[]
  jam: JamFrame[]
  aircraft: [string, string, string, number, number[]][]
  ships: [number, string, string, number[]][]
  incidents: GlobeIncident[]
}

export interface Track {
  id: string
  label: string
  kind: string
  emergency: boolean
  /** sample times, 10-second units after t0 */
  t: Float32Array
  lat: Float32Array
  lon: Float32Array
  /** flight level (aircraft) or 0 (ships) */
  alt: Float32Array
  /** degraded GPS (aircraft) or spoofed position (ships) */
  flag: Uint8Array
  /** 1 where the step to the next report is physically impossible (a position jump) */
  jump: Uint8Array
}

export interface CellGeo {
  lat: number
  lon: number
  bearing: number
  km: number
}

export interface Dataset {
  file: GlobeFile
  aircraft: Track[]
  ships: Track[]
  cells: CellGeo[]
  /** time span covered, ms */
  start: number
  end: number
}

function tracks(rows: [string | number, string, string, number, number[]][], stride: number, hasAlt: boolean): Track[] {
  return rows.map(([id, label, kind, emerg, p]) => {
    const n = p.length / stride
    const tr: Track = {
      id: String(id), label: label || String(id), kind, emergency: !!emerg,
      t: new Float32Array(n), lat: new Float32Array(n), lon: new Float32Array(n),
      alt: new Float32Array(n), flag: new Uint8Array(n), jump: new Uint8Array(n),
    }
    for (let k = 0; k < n; k++) {
      const o = k * stride
      tr.t[k] = p[o]
      tr.lat[k] = p[o + 1] / 100
      tr.lon[k] = p[o + 2] / 100
      if (hasAlt) {
        tr.alt[k] = p[o + 3]
        tr.flag[k] = p[o + 4]
      } else {
        tr.flag[k] = p[o + 3]
      }
    }
    // Mark impossible steps, so a spoofed report shows as a jump, not as a flight at 15,000 kt
    const maxKt = hasAlt ? 1200 : 60
    for (let k = 0; k < n - 1; k++) {
      const hours = ((tr.t[k + 1] - tr.t[k]) * 10) / 3600
      const nm = haversineKm(tr.lat[k], tr.lon[k], tr.lat[k + 1], tr.lon[k + 1]) / 1.852
      if (nm > 2 && nm / Math.max(hours, 1 / 3600) > maxKt) tr.jump[k] = 1
    }
    return tr
  })
}

export function prepare(file: GlobeFile): Dataset {
  const cells: CellGeo[] = []
  for (let i = 0; i < file.cells.length; i++) {
    const o = i * 4
    cells.push({ lat: file.geo[o] / 1000, lon: file.geo[o + 1] / 1000, bearing: file.geo[o + 2] / 10, km: file.geo[o + 3] / 10 })
  }
  const aircraft = tracks(file.aircraft, 5, true)
  const ships = tracks(file.ships.map(([m, nm, ty, p]) => [m, nm, ty, 0, p]), 4, false)
  return { file, aircraft, ships, cells, start: file.t0, end: file.t0 + (file.n - 1) * file.step }
}

export async function loadDataset(name: DsName, base: string, signal?: AbortSignal): Promise<Dataset> {
  const r = await fetch(`${base}demo/${name}/globe.json`, { signal })
  if (!r.ok) throw new Error(`Could not load the ${name} data (${r.status})`)
  return prepare((await r.json()) as GlobeFile)
}

// --------------------------------------------------------------------------------------------- //
// Sampling a track at any moment
// --------------------------------------------------------------------------------------------- //
export interface Sample {
  lat: number
  lon: number
  alt: number
  flag: number
  /** 0..1, fades in at the first report and out after the last */
  alpha: number
}

/** Index of the last sample at or before t (-1 if t is before the first). */
export function searchTime(ts: Float32Array, t: number): number {
  let lo = 0
  let hi = ts.length - 1
  if (t < ts[0]) return -1
  if (t >= ts[hi]) return hi
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (ts[mid] <= t) lo = mid
    else hi = mid - 1
  }
  return lo
}

export const SAMPLE_RULES = {
  /** don't draw a straight line through gaps longer than this (20 min) */
  maxGap: 120,
  /** keep showing the last known position this long (5 min) */
  hold: 30,
  /** fade length (1 min) */
  fade: 6,
}

function copy(tr: Track, i: number, out: Sample, alpha: number): Sample {
  out.lat = tr.lat[i]
  out.lon = tr.lon[i]
  out.alt = tr.alt[i]
  out.flag = tr.flag[i]
  out.alpha = Math.max(0, Math.min(1, alpha))
  return out
}

/** Where the thing was at time t (10-second units), or null if it was not being received. */
export function sampleTrack(tr: Track, t: number, out: Sample, rules = SAMPLE_RULES): Sample | null {
  const n = tr.t.length
  if (n === 0) return null
  const first = tr.t[0]
  const last = tr.t[n - 1]
  if (t < first - rules.fade || t > last + rules.hold) return null
  const i = searchTime(tr.t, t)
  if (i < 0) return copy(tr, 0, out, 1 - (first - t) / rules.fade)
  if (i >= n - 1) return copy(tr, n - 1, out, (last + rules.hold - t) / rules.fade)
  const t0 = tr.t[i]
  const t1 = tr.t[i + 1]
  const dt = t1 - t0
  if (dt > rules.maxGap) {
    if (t - t0 <= rules.hold) return copy(tr, i, out, (t0 + rules.hold - t) / rules.fade)
    if (t1 - t <= rules.fade) return copy(tr, i + 1, out, 1 - (t1 - t) / rules.fade)
    return null
  }
  // a position jump: keep the last report until the next one arrives
  if (tr.jump[i]) return copy(tr, i, out, 1)
  const f = dt > 0 ? (t - t0) / dt : 0
  out.lat = tr.lat[i] + (tr.lat[i + 1] - tr.lat[i]) * f
  out.lon = tr.lon[i] + (tr.lon[i + 1] - tr.lon[i]) * f
  out.alt = tr.alt[i] + (tr.alt[i + 1] - tr.alt[i]) * f
  out.flag = f < 0.5 ? tr.flag[i] : tr.flag[i + 1]
  out.alpha = 1
  return out
}

/** ms timestamp → 10-second units of a dataset */
export const toTu = (ds: Dataset, ms: number) => (ms - ds.file.t0) / ds.file.tu
/** ms timestamp → fractional frame index */
export const toFrame = (ds: Dataset, ms: number) => (ms - ds.file.t0) / ds.file.step

/**
 * The position jump of a track between two times (ms), as [lat, lon] from → to, or null.
 * With `toward`, the jump that lands closest to that spot (a ship sent to a false position);
 * otherwise the first jump nearly as big as the biggest (the leap out, not the snap back).
 */
export function biggestJump(
  ds: Dataset, tr: Track, startMs: number, endMs: number, toward?: [number, number],
): { from: [number, number]; to: [number, number]; at: number } | null {
  const a = toTu(ds, startMs) - 6
  const b = toTu(ds, endMs) + 6
  const jumps: { k: number; km: number; miss: number }[] = []
  for (let k = 0; k < tr.t.length - 1; k++) {
    if (tr.t[k + 1] < a || tr.t[k] > b || !tr.jump[k]) continue
    const km = haversineKm(tr.lat[k], tr.lon[k], tr.lat[k + 1], tr.lon[k + 1])
    const miss = toward ? haversineKm(tr.lat[k + 1], tr.lon[k + 1], toward[0], toward[1]) : 0
    jumps.push({ k, km, miss })
  }
  if (!jumps.length) return null
  let best: number
  if (toward) best = jumps.reduce((p, c) => (c.miss < p.miss ? c : p)).k
  else {
    const max = Math.max(...jumps.map((j) => j.km))
    best = jumps.find((j) => j.km >= 0.8 * max)!.k
  }
  return {
    from: [tr.lat[best], tr.lon[best]],
    to: [tr.lat[best + 1], tr.lon[best + 1]],
    at: ds.file.t0 + tr.t[best + 1] * ds.file.tu,
  }
}
