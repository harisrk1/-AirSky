import { cellToBoundary } from 'h3-js'
import { useEffect, useMemo, useState } from 'react'
import { loadLand } from '../lib/land'

export interface MiniTrack {
  id: string
  color: string
  points: [number, number, number, number][] // lon, lat, ts, flag
}

interface Props {
  tracks: MiniTrack[]
  center: [number, number] // lon, lat
  cells?: string[]
  cellColor?: string
  height?: number
}

/**
 * A small, dependency-free SVG map for incident cards: coastline, the incident's
 * hexagons and the tracks of the aircraft/ships involved (dashed where degraded).
 */
export default function MiniMap({ tracks, center, cells = [], cellColor = '#f59e0b', height = 180 }: Props) {
  const [land, setLand] = useState<[number, number][][]>([])
  useEffect(() => {
    loadLand().then(setLand).catch(() => setLand([]))
  }, [])

  const W = 320
  const H = height
  const view = useMemo(() => {
    const lons: number[] = [center[0]]
    const lats: number[] = [center[1]]
    for (const t of tracks) for (const p of t.points) {
      lons.push(p[0])
      lats.push(p[1])
    }
    for (const c of cells.slice(0, 200)) for (const [lo, la] of cellToBoundary(c, true)) {
      lons.push(lo)
      lats.push(la)
    }
    let [w, e] = [Math.min(...lons), Math.max(...lons)]
    let [s, n] = [Math.min(...lats), Math.max(...lats)]
    const minSpan = 0.6
    if (e - w < minSpan) [w, e] = [(w + e) / 2 - minSpan / 2, (w + e) / 2 + minSpan / 2]
    if (n - s < minSpan) [s, n] = [(s + n) / 2 - minSpan / 2, (s + n) / 2 + minSpan / 2]
    const padX = (e - w) * 0.12
    const padY = (n - s) * 0.12
    w -= padX; e += padX; s -= padY; n += padY
    // keep the aspect ratio of the box (equirectangular with cos(lat) correction)
    const k = Math.cos(((s + n) / 2) * (Math.PI / 180))
    const sx = W / ((e - w) * k)
    const sy = H / (n - s)
    const scale = Math.min(sx, sy)
    const cx = (w + e) / 2
    const cy = (s + n) / 2
    const project = (lon: number, lat: number): [number, number] => [
      W / 2 + (lon - cx) * k * scale,
      H / 2 - (lat - cy) * scale,
    ]
    return { project, bbox: [cx - W / 2 / (k * scale), cy - H / 2 / scale, cx + W / 2 / (k * scale), cy + H / 2 / scale] }
  }, [tracks, cells, center, H])

  const landPaths = useMemo(() => {
    const [bw, bs, be, bn] = view.bbox
    const out: string[] = []
    for (const ring of land) {
      // skip rings entirely outside the view
      let inside = false
      for (const [lo, la] of ring) {
        if (lo >= bw - 1 && lo <= be + 1 && la >= bs - 1 && la <= bn + 1) {
          inside = true
          break
        }
      }
      if (!inside) continue
      out.push(ring.map(([lo, la], i) => `${i ? 'L' : 'M'}${view.project(lo, la).map((v) => v.toFixed(1)).join(',')}`).join('') + 'Z')
    }
    return out
  }, [land, view])

  const [cx, cy] = view.project(center[0], center[1])

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded-md border border-ink-700 bg-[#050a13]" style={{ height }}>
      {landPaths.map((d, i) => (
        <path key={i} d={d} fill="#0c1626" stroke="#2a4068" strokeWidth={0.6} />
      ))}
      {cells.slice(0, 200).map((c) => (
        <path
          key={c}
          d={cellToBoundary(c, true).map(([lo, la], i) => `${i ? 'L' : 'M'}${view.project(lo, la).join(',')}`).join('') + 'Z'}
          fill={cellColor}
          fillOpacity={0.25}
          stroke={cellColor}
          strokeWidth={0.8}
        />
      ))}
      {tracks.map((t) => {
        // split into segments at big gaps; dashed where the point is flagged
        const segs: { d: string; bad: boolean }[] = []
        let prev: [number, number, number, number] | null = null
        for (const p of t.points) {
          const [x, y] = view.project(p[0], p[1])
          const bad = p[3] > 0
          const gap = prev ? p[2] - prev[2] > 15 * 60_000 : true
          if (gap || !segs.length || segs[segs.length - 1].bad !== bad) {
            const start = prev && !gap ? view.project(prev[0], prev[1]) : [x, y]
            segs.push({ d: `M${start[0].toFixed(1)},${start[1].toFixed(1)}`, bad })
          }
          segs[segs.length - 1].d += `L${x.toFixed(1)},${y.toFixed(1)}`
          prev = p
        }
        return segs.map((sg, i) => (
          <path
            key={`${t.id}-${i}`}
            d={sg.d}
            fill="none"
            stroke={sg.bad ? '#f59e0b' : t.color}
            strokeWidth={sg.bad ? 1.8 : 1.3}
            strokeDasharray={sg.bad ? '3 2' : undefined}
            strokeOpacity={0.9}
          />
        ))
      })}
      <circle cx={cx} cy={cy} r={5} fill="none" stroke="#fff" strokeWidth={1.5} />
      <circle cx={cx} cy={cy} r={1.8} fill="#fff" />
    </svg>
  )
}
