/**
 * Static demo mode (VITE_DEMO=1): answers the app's API calls from pre-computed
 * JSON files (produced by scripts/export_demo.py) so AIRSKY can run on a static
 * host such as GitHub Pages — no backend needed.
 *
 * Three datasets: "real" (real adsb.lol data, 17 June 2025), "latest" (the newest day adsb.lol has
 * published, rebuilt every morning) and "sim" (the scripted synthetic world with ships and an
 * air+sea confirmation). Map frames exist every
 * 5 minutes of data time, so the map steps rather than glides during playback.
 */
import type { Aircraft, JamCell, JamLevel, Ship, Track, TrackPoint } from './types'

export const DEMO = import.meta.env.VITE_DEMO === '1'
export type Dataset = 'real' | 'latest' | 'sim'

export function demoDataset(): Dataset {
  const d = new URLSearchParams(window.location.search).get('data')
  return d === 'sim' || d === 'latest' ? d : 'real'
}

/** Switch dataset by reloading with ?data= (keeps things simple and shareable). */
export function switchDataset(ds: Dataset): void {
  const url = new URL(window.location.href)
  url.searchParams.set('data', ds)
  url.searchParams.delete('incident')
  url.hash = ''
  window.location.href = url.toString()
}

const BASE = `${import.meta.env.BASE_URL}demo/`
const cache = new Map<string, Promise<unknown>>()

function load<T>(rel: string): Promise<T> {
  let p = cache.get(rel)
  if (!p) {
    p = fetch(BASE + rel).then((r) => {
      if (!r.ok) throw new Error(`${r.status} for demo/${rel}`)
      return r.json()
    })
    cache.set(rel, p)
    p.catch(() => cache.delete(rel))
  }
  return p as Promise<T>
}

interface Meta {
  status: Record<string, unknown> & { mode: string; now: number }
  config: Record<string, unknown>
  frames: { first: number; last: number; step: number; chunk: number }
}

const LEVELS: JamLevel[] = ['none', 'low', 'medium', 'high', 'no_data']
type Row = (string | number | null)[]

const expandAc = (r: Row): Aircraft => ({
  hex: r[0] as string, callsign: r[1] as string, type: r[2] as string, lat: r[3] as number, lon: r[4] as number,
  alt: r[5] as number | null, alt_geom: r[6] as number | null, gs: r[7] as number | null, track: r[8] as number | null,
  nic: r[9] as number | null, nac_p: r[10] as number | null, squawk: r[11] as string, ground: Boolean(r[12]),
  degraded: Boolean(r[13]), emergency: Boolean(r[14]), ts: r[15] as number, source: 'demo',
})

const expandShip = (r: Row): Ship => ({
  mmsi: r[0] as number, name: r[1] as string, ship_type: r[2] as number | null, type_label: r[3] as string,
  lat: r[4] as number, lon: r[5] as number, sog: r[6] as number | null, cog: r[7] as number | null,
  heading: r[8] as number | null, ts: r[9] as number, source: 'demo', flagged: (r[10] as string | null) ?? null,
})

const expandCell = (r: Row): JamCell => ({
  h3: r[0] as string, total: r[1] as number, degraded: r[2] as number, ratio: r[3] as number, level: LEVELS[r[4] as number],
})

function counts(cells: JamCell[]): Record<JamLevel, number> {
  const c: Record<JamLevel, number> = { none: 0, low: 0, medium: 0, high: 0, no_data: 0 }
  for (const x of cells) c[x.level]++
  return c
}

function num(v: unknown): number | undefined {
  return v === undefined || v === '' ? undefined : Number(v)
}

/** Snap a time to the frame grid, inside the dataset's range. */
function frameAt(f: Meta['frames'], t: number | undefined, every = f.step): number {
  const at = t ?? f.last
  const snapped = Math.floor(at / every) * every
  return Math.min(f.last, Math.max(f.first, snapped))
}

async function frame<T>(kind: 'air' | 'sea' | 'jam', t: number, f: Meta['frames']): Promise<T[]> {
  const chunk = Math.floor(t / f.chunk) * f.chunk
  try {
    const file = await load<Record<string, T[]>>(`${demoDataset()}/frames/${kind}-${chunk}.json`)
    return file[String(t)] ?? []
  } catch {
    return [] // e.g. no ships in the real-day dataset
  }
}

/** The demo's stand-in for the REST API. */
export async function demoGet(path: string, params: Record<string, string | number | boolean | undefined> = {}): Promise<unknown> {
  const ds = demoDataset()
  const meta = await load<Meta>(`${ds}/meta.json`)
  const f = meta.frames

  if (path === '/health') return { status: 'ok', version: 'demo', mode: meta.status.mode, uptime_s: 0 }
  if (path === '/api/config') return meta.config
  if (path === '/api/status') return meta.status
  if (path === '/api/static/land') return load('land.geojson')

  if (path === '/api/aircraft') {
    const t = frameAt(f, num(params.at))
    const aircraft = (await frame<Row>('air', t, f)).map(expandAc)
    return { at: t, count: aircraft.length, aircraft }
  }
  if (path === '/api/ships') {
    if (ds !== 'sim') return { at: f.last, count: 0, ships: [] } // no historical AIS for the real days
    const t = frameAt(f, num(params.at))
    const ships = (await frame<Row>('sea', t, f)).map(expandShip)
    return { at: t, count: ships.length, ships }
  }
  if (path === '/api/jamming') {
    const end = num(params.end) ?? f.last
    const start = num(params.start) ?? end - 15 * 60_000
    let cells: JamCell[]
    if (end - start > 2 * 3_600_000) {
      const all = await load<Record<string, Row[]>>(`${ds}/frames/jam24.json`)
      cells = (all[String(frameAt(f, end, f.chunk))] ?? []).map(expandCell)
    } else {
      cells = (await frame<Row>('jam', frameAt(f, end), f)).map(expandCell)
    }
    return { start, end, resolution: 4, counts: counts(cells), cells }
  }
  if (path === '/api/coverage') {
    const all = await load<Record<string, { air: string[]; sea: { h3: string; ships: number }[] }>>(`${ds}/frames/coverage.json`)
    const t = frameAt(f, num(params.end), 15 * 60_000)
    return { start: t - 3_600_000, end: t, ...(all[String(t)] ?? { air: [], sea: [] }) }
  }
  if (path === '/api/incidents') return load(`${ds}/incidents.json`)
  if (path.startsWith('/api/incidents/')) {
    const all = await load<Record<string, unknown>>(`${ds}/details.json`)
    const det = all[decodeURIComponent(path.slice('/api/incidents/'.length))]
    if (!det) throw new Error('incident not found')
    return det
  }
  if (path === '/api/stats') return load(`${ds}/stats.json`)
  if (path === '/api/brief') return load(`${ds}/brief.json`)

  const ac = path.match(/^\/api\/track\/aircraft\/(\w+)$/)
  const sh = path.match(/^\/api\/track\/ship\/(\d+)$/)
  if (ac || sh) {
    const id = (ac ?? sh)![1].toLowerCase()
    const file = await load<Record<string, { label: string; type: string; p: Row[] }>>(
      `${ds}/tracks/${ac ? 'a' : 's'}-${id.slice(-1)}.json`,
    ).catch(() => ({}) as Record<string, { label: string; type: string; p: Row[] }>)
    const tr = file[id]
    const start = num(params.start) ?? -Infinity
    const end = num(params.end) ?? Infinity
    const points: TrackPoint[] = (tr?.p ?? [])
      .map((r): TrackPoint =>
        ac
          ? { ts: r[0] as number, lat: r[1] as number, lon: r[2] as number, alt: r[3] as number | null,
              alt_geom: r[4] as number | null, gs: r[5] as number | null, nic: r[6] as number | null,
              nac_p: r[7] as number | null, squawk: r[8] as string, degraded: Boolean(r[9]) }
          : { ts: r[0] as number, lat: r[1] as number, lon: r[2] as number, sog: r[3] as number | null,
              flag: (r[4] as string | null) ?? null },
      )
      .filter((p) => p.ts >= start && p.ts <= end)
    const track: Track = {
      kind: ac ? 'aircraft' : 'ship', id, label: tr?.label ?? id, type: tr?.type ?? '', points,
      first_degraded: points.find((p) => p.degraded)?.ts ?? null,
    }
    return track
  }
  throw new Error(`demo: no static data for ${path}`)
}

/** URL of the land polygons for the offline basemap. */
export function landUrl(): string {
  return DEMO ? `${window.location.origin}${BASE}land.geojson` : `${window.location.origin}/api/static/land`
}
