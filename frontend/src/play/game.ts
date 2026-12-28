/**
 * "Spot the spoof": the rules, the scores and the camera framing. No DOM and no WebGL here,
 * so it can be tested on its own. The rounds come from scripts/game_rounds.py, built from a
 * real day of adsb.lol data and AIRSKY's own detectors.
 */
import { fovFor, type Rig } from '../globe/camera'
import { clamp, DEG, haversineKm } from '../globe/geo'

export type Note = 'spoof' | 'gap' | 'turn' | 'normal'

export interface PlayTrack {
  id: string
  cs: string
  type: string
  note: Note
  /** [seconds after the round's start, lat, lon, flight level, degraded GPS 0/1] */
  p: number[][]
  /** longest silence, minutes (decoys) */
  gap?: number
  /** sharpest turn, degrees (decoys) */
  turn?: number
}

export interface SpoofRound {
  kind: 'spoof'
  id: string
  /** the round's start, ms UTC */
  t0: number
  /** its length, seconds */
  dur: number
  answer: number
  tracks: PlayTrack[]
  jump: { at: number; from: [number, number]; to: [number, number]; nm: number; s: number; kt: number }
  title: string
}

export interface ZoneRound {
  kind: 'zone'
  id: string
  /** the moment, ms UTC */
  t: number
  area: string
  centre: [number, number]
  /** [lat, lon, degraded 0/1] */
  aircraft: number[][]
  /** [lat, lon, level 1-3, bearing to first corner, corner distance km, part of the incident 0/1] */
  cells: number[][]
  degraded: number
  /** the incident's length, minutes */
  min: number
  title: string
}

export type Round = SpoofRound | ZoneRound

export interface GameFile {
  v: 1
  day: string
  label: string
  rounds: Round[]
  daily: number[]
}

export const LETTERS = ['A', 'B', 'C', 'D']
export const MAX_POINTS = 1000

/** Points for a tap this far (km) from the middle of the interference. 0 km: 1000, 100 km: 513, 300 km: 135. */
export const zonePoints = (km: number) => Math.round(MAX_POINTS * Math.exp(-Math.max(0, km) / 150))

export const spoofPoints = (pick: number, answer: number) => (pick === answer ? MAX_POINTS : 0)

/** A round counts as a hit for the summary squares at half marks or better. */
export const isHit = (points: number) => points >= MAX_POINTS / 2

export function rank(total: number, rounds: number): string {
  const f = total / (rounds * MAX_POINTS)
  if (f >= 0.9) return 'Spoof hunter'
  if (f >= 0.7) return 'Analyst'
  if (f >= 0.45) return 'Watch officer'
  return 'Trainee'
}

export const thousands = (n: number) => Math.round(n).toLocaleString('en-US')

/** The text people paste: no emoji, just the day, the rounds and the link. */
export function shareText(label: string, points: number[], url: string, practice = false): string {
  const total = points.reduce((a, b) => a + b, 0)
  const squares = points.map((p) => (isHit(p) ? '■' : '□')).join('')
  const head = practice ? `AIRSKY Spot the spoof · practice · ${label}` : `AIRSKY Spot the spoof · ${label}`
  return `${head}\n${squares}  ${thousands(total)} / ${thousands(points.length * MAX_POINTS)}\nCan you spot GPS spoofing in real flight data?\n${url}`
}

/** Every point a round puts on screen, so the camera can frame them all. */
export function roundPoints(r: Round): [number, number][] {
  if (r.kind === 'spoof') return r.tracks.flatMap((t) => t.p.map((q) => [q[1], q[2]] as [number, number]))
  // a zone round frames the whole field of aircraft, not the answer
  return r.aircraft.map((a) => [a[0], a[1]] as [number, number])
}

/**
 * A camera that shows all these points inside the part of the screen the game leaves free:
 * `free` is the share of the height (below the bar, above the card) and of the width.
 */
export function frame(points: [number, number][], aspect: number, free = { h: 0.56, w: 0.86, y: -0.1 }, tilt = 26): Rig {
  let la0 = 90, la1 = -90, lo0 = 180, lo1 = -180
  for (const [la, lo] of points) {
    la0 = Math.min(la0, la)
    la1 = Math.max(la1, la)
    lo0 = Math.min(lo0, lo)
    lo1 = Math.max(lo1, lo)
  }
  const lat = (la0 + la1) / 2
  const lon = (lo0 + lo1) / 2
  // spans in globe units (1 = Earth's radius), with a little room round the edges
  const ns = (Math.max(0.15, la1 - la0) * DEG) * 1.12
  const ew = (Math.max(0.15, lo1 - lo0) * DEG * Math.cos(lat * DEG)) * 1.12
  const tan = Math.tan((fovFor(aspect) / 2) * DEG)
  // visible height at the target = 2 · dist · tan(fov/2); tilting foreshortens north-south a little
  const dist = Math.max(ns / Math.cos(tilt * DEG * 0.5) / free.h, ew / (free.w * aspect)) / (2 * tan)
  return { lat, lon, dist: clamp(dist, 0.02, 2.4), tilt, heading: 0, sx: 0, sy: free.y }
}

/** Kilometres between two [lat, lon] points. */
export const km = (a: [number, number], b: [number, number]) => haversineKm(a[0], a[1], b[0], b[1])

/** Where a track is at `s` seconds into the round, interpolated; null before it starts or inside a gap. */
export function trackAt(tr: PlayTrack, s: number, gapS = 180): [number, number] | null {
  const p = tr.p
  if (!p.length || s < p[0][0]) return null
  if (s >= p[p.length - 1][0]) return [p[p.length - 1][1], p[p.length - 1][2]]
  let lo = 0
  let hi = p.length - 1
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1
    if (p[m][0] <= s) lo = m
    else hi = m
  }
  const a = p[lo]
  const b = p[hi]
  if (b[0] - a[0] > gapS) return [a[1], a[2]]
  const f = (s - a[0]) / Math.max(1, b[0] - a[0])
  return [a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]
}

/** Five practice rounds from the pools, never today's, with two zone rounds when there are any. */
export function practiceSet(files: GameFile[], exclude: Set<string>, seed: number): Round[] {
  let s = seed >>> 0 || 1
  const rnd = () => {
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    return (s >>> 0) / 4294967296
  }
  const pool = files.flatMap((f) => f.rounds).filter((r) => !exclude.has(r.id))
  const pick = (kind: Round['kind'], n: number) => {
    const xs = pool.filter((r) => r.kind === kind)
    for (let i = xs.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1))
      ;[xs[i], xs[j]] = [xs[j], xs[i]]
    }
    return xs.slice(0, n)
  }
  const zones = pick('zone', 2)
  const spoofs = pick('spoof', 5 - zones.length)
  // easy to hard within the spoofs: bigger leaps first
  spoofs.sort((a, b) => (b as SpoofRound).jump.nm - (a as SpoofRound).jump.nm)
  const out: Round[] = []
  while (out.length < 5 && (spoofs.length || zones.length)) {
    const next = out.length % 2 === 1 && zones.length ? zones.shift() : spoofs.shift() ?? zones.shift()
    if (next) out.push(next)
  }
  return out
}

/** Pakistan time of day, "21:42". */
export function pkt(ms: number): string {
  const d = new Date(ms + 5 * 3_600_000)
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`
}

/** What each decoy teaches, and why the answer is the answer. Plain words for the reveal card. */
export function explain(r: SpoofRound): { answer: string; notes: string[] } {
  const a = r.tracks[r.answer]
  const L = LETTERS[r.answer]
  const answer =
    `${L} (${a.cs}) reported a position ${thousands(r.jump.nm)} nm away in ${thousands(r.jump.s)} s. ` +
    `That is ${thousands(r.jump.kt)} kt; airliners cruise near 480. AIRSKY flags any jump faster than 1,200 kt ` +
    `as likely spoofing: the receiver was fed a false position, and the crew did nothing wrong.`
  const notes: string[] = []
  r.tracks.forEach((t, i) => {
    if (i === r.answer) return
    if (t.note === 'gap' && t.gap) {
      notes.push(`${LETTERS[i]} went quiet for ${Math.round(t.gap)} min: out of receiver range, not spoofed. AIRSKY shows that as no data.`)
    } else if (t.note === 'turn' && t.turn) {
      notes.push(`${LETTERS[i]} turned ${Math.round(t.turn)}°: a real manoeuvre at a normal speed.`)
    }
  })
  return { answer, notes }
}

/** Seconds of data time the round plays through in `playS` real seconds. */
export const playRate = (r: SpoofRound, playS = 7) => r.dur / playS

