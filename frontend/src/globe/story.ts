import { cloneRig, lerpRig, type Rig } from './camera'
import type { Dataset } from './data'
import { clamp, easeInOutCubic, smoothstep } from './geo'
import type { Moments, View } from './world'

/**
 * The scroll story. Each chapter is a tall section whose copy stays pinned while the page scrolls;
 * the scene follows a smoothed copy of the scroll position through a list of keyframes.
 * Chapter i covers story positions [i, i+1); its keyframes sit at local positions, by default
 * 0.25 (copy fully in) and 0.75 (copy about to leave). Between chapters the camera flies.
 */

export interface Shot {
  at: number
  rig: Rig
  /** overrides for tall, narrow screens, where copy sits above the globe */
  m?: Partial<Rig>
  view: Partial<Omit<View, 'rig'>>
  /** let time run on by itself (hero) */
  drift?: number
  /** a slow sway of the globe (hero) */
  sway?: number
}

interface Key {
  pos: number
  chapter: number
  rig: Rig
  m: Rig
  view: View
  drift: number
  sway: number
}

export const emptyView = (rig: Rig): View => ({
  rig, rt: 0, st: 0, sim: 0, air: 0, trail: 0, cols: 0, clean: 0, gaps: 0, ships: 0, labels: 0,
  jump: 0, shipArcs: 0, fCells: 0, fAir: 0, fShips: 0, hud: 0, tally: 0,
})

const NUMERIC: (keyof Omit<View, 'rig'>)[] = [
  'rt', 'st', 'sim', 'air', 'trail', 'cols', 'clean', 'gaps', 'ships', 'labels', 'jump', 'shipArcs',
  'fCells', 'fAir', 'fShips', 'hud', 'tally',
]

export interface StoryFrame {
  view: View
  drift: number
  sway: number
  chapter: number
}

export class Story {
  private keys: Key[] = []
  private tops: number[] = []
  private heights: number[] = []
  private readonly out: StoryFrame
  private readonly tmpRig: Rig
  readonly sections: HTMLElement[]
  readonly copies: HTMLElement[]

  constructor(sections: HTMLElement[], copies: HTMLElement[]) {
    this.sections = sections
    this.copies = copies
    const r: Rig = { lat: 0, lon: 0, dist: 3, tilt: 0, heading: 0, sx: 0, sy: 0 }
    this.out = { view: emptyView(cloneRig(r)), drift: 0, sway: 0, chapter: 0 }
    this.tmpRig = cloneRig(r)
    this.measure()
  }

  get chapters() {
    return this.sections.length
  }

  setShots(shots: Shot[][]) {
    let carry = emptyView({ lat: 0, lon: 0, dist: 3, tilt: 0, heading: 0, sx: 0, sy: 0 })
    this.keys = []
    shots.forEach((list, chapter) => {
      for (const s of list) {
        // anything a keyframe doesn't say about time is carried over from the one before, so time never jumps
        const view: View = { ...emptyView(s.rig), rt: carry.rt, st: carry.st, ...s.view, rig: s.rig }
        carry = view
        this.keys.push({
          pos: chapter + s.at, chapter, rig: s.rig, m: { ...s.rig, ...s.m }, view,
          drift: s.drift ?? 0, sway: s.sway ?? 0,
        })
      }
    })
  }

  measure() {
    const y = window.scrollY
    this.tops = this.sections.map((s) => s.getBoundingClientRect().top + y)
    this.heights = this.sections.map((s) => s.offsetHeight)
  }

  /** Story position for a scroll offset: based on where the middle of the screen is. */
  position(scrollY: number, vh: number): number {
    const c = scrollY + vh / 2
    const n = this.tops.length
    if (!n) return 0
    if (c < this.tops[0]) return 0
    for (let i = 0; i < n; i++) {
      const top = this.tops[i]
      const h = this.heights[i]
      if (c < top + h) return i + (c - top) / h
    }
    return n
  }

  /** Scroll offset that puts story position p in the middle of the screen. */
  scrollFor(p: number, vh: number): number {
    const i = clamp(Math.floor(p), 0, this.tops.length - 1)
    return this.tops[i] + (p - i) * this.heights[i] - vh / 2
  }

  frame(p: number, narrow: boolean): StoryFrame {
    const k = this.keys
    const o = this.out
    if (!k.length) return o
    let a = k[0]
    let b = k[0]
    let t = 0
    if (p <= k[0].pos) a = b = k[0]
    else if (p >= k[k.length - 1].pos) a = b = k[k.length - 1]
    else {
      for (let i = 0; i < k.length - 1; i++) {
        if (p >= k[i].pos && p <= k[i + 1].pos) {
          a = k[i]
          b = k[i + 1]
          const raw = (p - a.pos) / Math.max(1e-6, b.pos - a.pos)
          // inside a chapter, move evenly with the scroll; between chapters, ease the flight
          t = a.chapter === b.chapter ? raw : easeInOutCubic(raw)
          break
        }
      }
    }
    lerpRig(narrow ? a.m : a.rig, narrow ? b.m : b.rig, t, this.tmpRig)
    Object.assign(o.view.rig, this.tmpRig)
    for (const f of NUMERIC) o.view[f] = a.view[f] + (b.view[f] - a.view[f]) * t
    o.drift = a.drift + (b.drift - a.drift) * t
    o.sway = a.sway + (b.sway - a.sway) * t
    o.chapter = clamp(Math.floor(p), 0, this.sections.length - 1)
    return o
  }

  /** Fade and lift each chapter's copy from the real (unsmoothed) story position. */
  updateCopy(p: number, narrow = false) {
    const last = this.copies.length - 1
    // The words are pinned (sticky) from about 0.23 to 0.77 of their chapter. They are readable the
    // moment their headline rises over the bottom edge, and gone before it slides under the bar on the
    // way out, so whatever text is on screen is legible wherever a scroll or a page jump lands.
    // (On phones the copy sits right under the bar: it arrives earlier and leaves sooner.)
    const i0 = narrow ? -0.19 : -0.125
    const i1 = narrow ? -0.12 : -0.06
    const o0 = narrow ? 0.71 : 0.76
    const o1 = narrow ? 0.78 : 0.84
    this.copies.forEach((el, i) => {
      const local = p - i
      const inA = i === 0 ? 1 : smoothstep(i0, i1, local)
      const outA = i === last ? 1 : 1 - smoothstep(i === 0 ? 0.38 : o0, i === 0 ? 0.6 : o1, local)
      const a = Math.min(inA, outA)
      const lift = (1 - inA) * 28 - (1 - outA) * 28
      const q = Math.round(a * 1000) / 1000
      if (el.dataset.a !== String(q)) {
        el.dataset.a = String(q)
        el.style.opacity = String(q)
        el.style.transform = q < 1 ? `translate3d(0, ${lift.toFixed(1)}px, 0)` : ''
        el.style.visibility = q <= 0 ? 'hidden' : 'visible'
      }
    })
  }
}

// ------------------------------------------------------------------------------------------------ //
// The chapters
// ------------------------------------------------------------------------------------------------ //
const MIN = 60_000

/** The busiest moment of a dataset: the 5-minute frame with the most degraded aircraft. */
export function peakTime(ds: Dataset): number {
  let best = 0
  let bestK = 0
  ds.file.jam.forEach((fr, k) => {
    let s = 0
    for (let j = 0; j < fr.i.length; j += 4) s += fr.i[j + 2]
    if (s > best) {
      best = s
      bestK = k
    }
  })
  return ds.file.t0 + bestK * ds.file.step
}

const R = (lat: number, lon: number, dist: number, tilt: number, heading: number, sx: number, sy: number): Rig => ({
  lat, lon, dist, tilt, heading, sx, sy,
})

export function buildShots(real: Dataset, mr: Moments, sim: Dataset | null, ms: Moments | null): Shot[][] {
  const start = real.start
  const end = real.end
  const longest = mr.longest
  const lStart = longest?.start ?? start + 3 * 60 * MIN
  const lEnd = longest?.end ?? lStart + 3 * 60 * MIN
  const jAt = mr.jump?.at ?? lEnd + 2 * 60 * MIN
  const peak = peakTime(real)
  const conf = ms?.confirm
  const sStart = conf ? conf.start - 8 * MIN : sim?.start ?? 0
  const sEnd = conf ? Math.min(conf.end, conf.start + 50 * MIN) : sStart + 50 * MIN
  const lla = longest?.lat ?? 23.7
  const llo = longest?.lon ?? 60
  const jf = mr.jump?.from ?? [25, 56.8]
  const jt = mr.jump?.to ?? [30.9, 60.9]
  const jlat = (jf[0] + jt[0]) / 2
  const jlon = (jf[1] + jt[1]) / 2
  // the ships' story: centred between where they really were and the one spot they all reported
  const spot = ms?.shipSpoof
  const sla = spot ? (spot.inc.lat + spot.to[0]) / 2 : conf?.lat ?? 25
  const slo = spot ? (spot.inc.lon + spot.to[1]) / 2 : conf?.lon ?? 60.3

  const air = { air: 1, trail: 1 }
  return [
    // 0 · hero: the night side of the planet, aircraft drifting
    [
      { at: 0.25, rig: R(11, 62, 2.6, 0, 0, 0, 0.43), m: { dist: 2.7, sy: 0.3 }, view: { ...air, rt: start, labels: 0 }, drift: 1, sway: 1 },
      { at: 0.5, rig: R(13, 62, 2.3, 0, 0, 0, 0.4), m: { dist: 2.5, sy: 0.28 }, view: { ...air, rt: start }, drift: 1, sway: 1 },
    ],
    // 1 · every airliner grades its own GPS
    [
      { at: 0.25, rig: R(25, 60.5, 1.3, 26, -12, 0.17, 0.03), m: { dist: 1.4, sx: 0, sy: 0.2 }, view: { ...air, rt: start + 5 * MIN, labels: 1 }, drift: 1 },
      { at: 0.75, rig: R(25, 61.5, 1.2, 30, -4, 0.17, 0.03), m: { dist: 1.3, sx: 0, sy: 0.2 }, view: { ...air, rt: start + 5 * MIN, labels: 1 }, drift: 1 },
    ],
    // 2 · the trust collapses: scrub from the start of the night to the longest episode
    [
      { at: 0.25, rig: R(24.4, 59.4, 0.72, 50, 16, 0.16, 0.06), m: { dist: 0.74, sx: 0, sy: 0.18 }, view: { ...air, rt: start + 10 * MIN, cols: 1, labels: 1, hud: 1 } },
      { at: 0.75, rig: R(24.2, 59.9, 0.64, 54, -6, 0.16, 0.06), m: { dist: 0.66, sx: 0, sy: 0.18 }, view: { ...air, rt: lStart, cols: 1, labels: 1, hud: 1 } },
    ],
    // 3 · the longest episode
    [
      { at: 0.25, rig: R(lla - 0.2, llo, 0.38, 58, -22, -0.15, 0.05), m: { dist: 0.4, sx: 0, sy: 0.18 }, view: { ...air, air: 0.85, rt: lStart, cols: 1, fCells: 1, labels: 1, hud: 1 } },
      { at: 0.75, rig: R(lla - 0.1, llo + 0.2, 0.34, 60, -44, -0.15, 0.05), m: { dist: 0.36, sx: 0, sy: 0.18 }, view: { ...air, air: 0.85, rt: lEnd, cols: 1, fCells: 1, labels: 1, hud: 1 } },
    ],
    // 4 · the position jump
    [
      { at: 0.25, rig: R(jlat - 1.2, jlon - 0.2, 1.0, 34, 14, 0.15, 0.04), m: { dist: 1.05, sx: 0, sy: 0.18 }, view: { ...air, rt: jAt - 4 * MIN, cols: 0.45, fAir: 1, labels: 1, hud: 1 } },
      { at: 0.5, rig: R(jlat - 1.1, jlon - 0.1, 0.96, 34, 9, 0.15, 0.04), m: { dist: 1.0, sx: 0, sy: 0.18 }, view: { ...air, rt: jAt + 1 * MIN, cols: 0.45, fAir: 1, jump: 1, labels: 1, hud: 1 } },
      { at: 0.75, rig: R(jlat - 1.0, jlon, 0.92, 34, 4, 0.15, 0.04), m: { dist: 0.96, sx: 0, sy: 0.18 }, view: { ...air, rt: jAt + 6 * MIN, cols: 0.45, fAir: 1, jump: 1, labels: 1, hud: 1 } },
    ],
    // 5 · honest about what it can't see
    [
      { at: 0.25, rig: R(22.6, 57.4, 1.05, 30, 6, -0.15, 0.02), m: { dist: 1.15, sx: 0, sy: 0.2 }, view: { air: 0.5, trail: 0.5, rt: jAt + 30 * MIN, cols: 0.5, clean: 1, gaps: 1, labels: 0.8, hud: 1 } },
      { at: 0.75, rig: R(22.9, 58.2, 0.95, 34, -4, -0.15, 0.02), m: { dist: 1.05, sx: 0, sy: 0.2 }, view: { air: 0.5, trail: 0.5, rt: end - 10 * MIN, cols: 0.5, clean: 1, gaps: 1, labels: 0.8, hud: 1 } },
    ],
    // 6 · ships can confirm it (simulation)
    [
      { at: 0.25, rig: R(sla - 0.5, slo + 0.15, 0.34, 28, 10, 0.16, 0.04), m: { dist: 0.36, sx: 0, sy: 0.2 }, view: { ...air, ships: 1, sim: 1, rt: end - 10 * MIN, st: sStart, cols: 1, fShips: 1, labels: 1, hud: 1 } },
      { at: 0.75, rig: R(sla - 0.45, slo, 0.28, 32, -8, 0.16, 0.04), m: { dist: 0.3, sx: 0, sy: 0.2 }, view: { ...air, ships: 1, sim: 1, rt: peak, st: sEnd, cols: 1, fShips: 1, shipArcs: 1, labels: 1, hud: 1 } },
    ],
    // 7 · fewer, better alerts
    [
      { at: 0.2, rig: R(24.2, 58.6, 1.55, 30, -10, -0.2, 0.02), m: { dist: 1.7, sx: 0, sy: 0.22 }, view: { air: 0.35, trail: 0.4, sim: 0, rt: peak, st: sEnd, cols: 1, labels: 0.6, tally: 0 } },
      { at: 0.75, rig: R(24, 59.6, 1.35, 38, 6, -0.2, 0.02), m: { dist: 1.5, sx: 0, sy: 0.22 }, view: { air: 0.35, trail: 0.4, sim: 0, rt: peak, st: sEnd, cols: 1, labels: 0.6, tally: 1 } },
    ],
    // 8 · explore
    [
      { at: 0.3, rig: R(22.5, 61, 1.65, 24, -6, 0, 0.2), m: { dist: 1.8, sy: 0.24 }, view: { ...air, sim: 0, rt: peak, st: sEnd, cols: 1, labels: 1 } },
      { at: 0.85, rig: R(22.5, 62.6, 1.55, 28, 6, 0, 0.2), m: { dist: 1.7, sy: 0.24 }, view: { ...air, sim: 0, rt: peak + 20 * MIN, st: sEnd, cols: 1, labels: 1 } },
    ],
  ]
}
