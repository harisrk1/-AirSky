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
  rig, rt: 0, st: 0, lt: 0, sim: 0, latest: 0, air: 0, trail: 0, cols: 0, clean: 0, gaps: 0, ships: 0, labels: 0,
  jump: 0, shipArcs: 0, fCells: 0, fAir: 0, fShips: 0, hud: 0, tally: 0,
})

const NUMERIC: (keyof Omit<View, 'rig'>)[] = [
  'rt', 'st', 'lt', 'sim', 'latest', 'air', 'trail', 'cols', 'clean', 'gaps', 'ships', 'labels', 'jump', 'shipArcs',
  'fCells', 'fAir', 'fShips', 'hud', 'tally',
]

export interface StoryFrame {
  view: View
  drift: number
  sway: number
  chapter: number
}

/**
 * Where a chapter's words fade, as distances along the chapter's CSS "cover" view-timeline range
 * (0 = the chapter's top meets the bottom of the screen). They fade in as the headline rises `fIn`
 * pixels over the bottom edge, and fade out over `fOut` pixels, done 4px before the headline meets the
 * bar. The first chapter (the hero) also fades out between 38% and 60% of its scroll; the last never does.
 */
export function fadeRanges(g: {
  H: number; rest: number; copyH: number; vh: number; barBottom: number; fIn: number; fOut: number
  first: boolean; last: boolean
}): { i0: number; i1: number; o0: number; o1: number } {
  const atBar = g.H + g.rest - g.barBottom - 4 + (g.vh - g.copyH)
  let o0 = atBar - g.fOut
  let o1 = atBar
  if (g.first) {
    o0 = Math.min(o0, 0.38 * g.H + g.vh / 2)
    o1 = Math.min(o1, 0.6 * g.H + g.vh / 2)
  }
  if (g.last) o0 = o1 = 1e6
  return { i0: g.rest, i1: g.rest + g.fIn, o0, o1: Math.max(o1, o0 + 1) }
}

// (guarded: this module is also loaded by the unit tests, outside a browser)
const reducedMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false }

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
  private shownA: number[] = []
  /** Where the words on screen are, in CSS pixels, and how visible: the globe keeps its labels and hatching out of this box. */
  readonly textBox = { x0: 0, y0: 0, x1: 0, y1: 0, a: 0 }
  private readonly bar = document.querySelector<HTMLElement>('.bar')
  /**
   * Where the browser can tie animations to scrolling itself (scroll-driven animations), the fades run
   * in CSS on the compositor, in step with the scroll on every painted frame, even while a heavy WebGL
   * frame keeps the main thread busy. This script then only measures where each fade begins and ends.
   */
  private readonly sda = typeof CSS !== 'undefined' && CSS.supports('animation-timeline: view()')
  private sized = ''
  private frames = 0

  /** Write each chapter’s fade ranges, in pixels along its scroll, for the CSS scroll-driven fades. */
  private measureFades(vh: number, barBottom: number, fIn: number, fOut: number) {
    const last = this.copies.length - 1
    this.copies.forEach((el, i) => {
      const sec = el.parentElement
      const head = el.querySelector<HTMLElement>('h1, h2')
      if (!sec || !head) return
      // the copy is sticky (so positioned): offsetTop is the headline's place in it, untouched by any nudge
      const r = fadeRanges({
        H: sec.offsetHeight, rest: head.offsetTop, copyH: el.offsetHeight, vh, barBottom, fIn, fOut,
        first: i === 0, last: i === last,
      })
      const vals: [string, number][] = [['--i0', r.i0], ['--i1', r.i1], ['--o0', r.o0], ['--o1', r.o1]]
      for (const [k, v] of vals) {
        const s = `${Math.round(v)}px`
        if (sec.style.getPropertyValue(k) !== s) sec.style.setProperty(k, s)
      }
    })
    if (!document.documentElement.classList.contains('sda')) {
      for (const el of this.copies) {
        el.style.opacity = ''
        el.style.transform = ''
        el.dataset.a = ''
      }
      document.documentElement.classList.add('sda')
    }
  }

  /**
   * Fade each chapter's words in and out. The fades are measured in pixels of scroll from where the
   * headline actually is, not in chapter fractions, so they behave the same at every screen height:
   * the words are readable once their headline has risen a little way over the bottom edge, and fully
   * gone before it can slide under the bar. A short time smoothing spreads a page jump's fade over a
   * few frames instead of one, without ever letting the words reach the bar visible.
   */
  updateCopy(p: number, dt: number) {
    const last = this.copies.length - 1
    const vh = window.innerHeight
    const barBottom = this.bar ? this.bar.getBoundingClientRect().bottom : 52
    const fIn = clamp(vh * 0.2, 110, 220)
    const fOut = clamp(vh * 0.3, 160, 300)
    const k = 1 - Math.exp(-dt * 14)
    if (this.sda) {
      // re-measure on resize, and now and then for late changes (web font, facts filled in)
      const size = `${window.innerWidth}x${vh}`
      if (size !== this.sized || this.frames++ % 30 === 0) {
        this.sized = size
        this.measureFades(vh, barBottom, fIn, fOut)
      }
    }
    // read every position first, then write, so the page is measured once per frame
    const geo = this.copies.map((el) => {
      const ch = el.parentElement!.getBoundingClientRect()
      if (ch.bottom < -vh || ch.top > 2 * vh) return null
      const box = el.getBoundingClientRect()
      const head = (el.querySelector('h1, h2') ?? el).getBoundingClientRect()
      return { ch, rest: head.top - box.top, h: box.height }
    })
    const shown: number[] = []
    this.copies.forEach((el, i) => {
      const g = geo[i]
      let inA = 0
      let outA = 0
      let cap = 0
      if (g) {
        // the copy is sticky inside its chapter: where would the headline sit without our nudge?
        const y = Math.min(Math.max(g.ch.top, 0), g.ch.bottom - g.h) + g.rest
        // scroll left before the headline meets the bar (counting the time it stays pinned)
        const toBar = g.rest - barBottom + (g.ch.bottom - g.h)
        inA = i === 0 ? 1 : smoothstep(0, fIn, vh - y)
        outA = i === last ? 1 : smoothstep(4, 4 + fOut, toBar)
        cap = i === last ? 1 : smoothstep(0, fOut * 0.45, toBar)
        if (i === 0) outA = Math.min(outA, 1 - smoothstep(0.38, 0.6, p))
      }
      const target = Math.min(inA, outA)
      shown[i] = Math.min(target, cap)
      if (this.sda) {
        // CSS draws the fade; keep words that are fully faded out of reach of clicks and focus
        const vis = target > 0 || cap > 0.02 ? 'visible' : 'hidden'
        if (el.style.visibility !== vis) el.style.visibility = vis
        return
      }
      const prev = this.shownA[i] ?? target
      const a = Math.min(cap, prev + (target - prev) * k)
      this.shownA[i] = a
      const lift = reducedMotion.matches ? 0 : (1 - inA) * 28 - (1 - outA) * 28
      const q = Math.round(a * 1000) / 1000
      const key = `${q}|${lift.toFixed(1)}`
      if (el.dataset.a !== key) {
        el.dataset.a = key
        el.style.opacity = String(q)
        el.style.transform = Math.abs(lift) > 0.05 ? `translate3d(0, ${lift.toFixed(1)}px, 0)` : ''
        el.style.visibility = q <= 0 ? 'hidden' : 'visible'
      }
    })
    this.boxFor(shown)
  }

  /** Measure the box around the most visible chapter's words; on phones, size its dark scrim to fit them. */
  private boxFor(shown: number[]) {
    const b = this.textBox
    let best = -1
    shown.forEach((a, i) => {
      if (a > 0.01 && (best < 0 || a > shown[best])) best = i
    })
    if (best < 0) {
      b.a = 0
      return
    }
    const el = this.copies[best]
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (const c of el.children) {
      const r = c.getBoundingClientRect()
      if (r.width < 1 || r.height < 1) continue
      x0 = Math.min(x0, r.left)
      y0 = Math.min(y0, r.top)
      x1 = Math.max(x1, r.right)
      y1 = Math.max(y1, r.bottom)
    }
    if (x1 < x0) {
      b.a = 0
      return
    }
    b.x0 = x0
    b.y0 = y0
    b.x1 = x1
    b.y1 = y1
    b.a = shown[best]
    // the phone scrim reaches just past the last line, however long the words run
    const scrim = `${Math.round((y1 - el.getBoundingClientRect().top + 90) / 8) * 8}px`
    if (el.style.getPropertyValue('--scrim') !== scrim) el.style.setProperty('--scrim', scrim)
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

/** The busiest moment and the hottest cell in it. */
export function peakSpot(ds: Dataset): { t: number; lat: number; lon: number } {
  const t = peakTime(ds)
  const fr = ds.file.jam[Math.round((t - ds.file.t0) / ds.file.step)]
  let best = -1
  let cell = -1
  if (fr) for (let j = 0; j < fr.i.length; j += 4) if (fr.i[j + 2] > best) [best, cell] = [fr.i[j + 2], fr.i[j]]
  const c = ds.cells[cell]
  return c ? { t, lat: c.lat, lon: c.lon } : { t, lat: 23.5, lon: 60 }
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
      { at: 0.25, rig: R(8, 62, 1.6, 0, 0, 0, 0.53), m: { dist: 1.75, sy: 0.17 }, view: { ...air, rt: start, labels: 0 }, drift: 1, sway: 1 },
      { at: 0.5, rig: R(10, 62, 1.48, 0, 0, 0, 0.5), m: { dist: 1.65, sy: 0.16 }, view: { ...air, rt: start }, drift: 1, sway: 1 },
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
      { at: 0.15, rig: R(sla - 0.5, slo + 0.15, 0.34, 28, 10, 0.16, 0.04), m: { dist: 0.36, sx: 0, sy: 0.2 }, view: { ...air, ships: 1, sim: 1, rt: end - 10 * MIN, st: sStart, cols: 1, fShips: 1, labels: 1, hud: 1 } },
      { at: 0.42, rig: R(sla - 0.4, slo + 0.05, 0.24, 32, 0, 0.16, 0.04), m: { dist: 0.26, sx: 0, sy: 0.2 }, view: { ...air, ships: 1, sim: 1, rt: peak, st: (sStart + sEnd) / 2, cols: 1, fShips: 1, labels: 1, hud: 1 } },
      { at: 0.7, rig: R(sla - 0.1, slo, 0.065, 46, -8, 0.16, 0.05), m: { dist: 0.07, sx: 0, sy: 0.2 }, view: { ...air, air: 0.7, ships: 1, sim: 1, rt: peak, st: sEnd, cols: 0.3, fShips: 1, shipArcs: 1, labels: 1, hud: 1 } },
    ],
    // 7 · fewer, better alerts
    [
      { at: 0.12, rig: R(24.2, 59, 1.5, 30, -10, -0.2, 0.02), m: { dist: 1.6, sx: 0, sy: 0.24 }, view: { air: 0.35, trail: 0.4, sim: 0, rt: peak, st: sEnd, cols: 1, labels: 0.6, tally: 0 } },
      { at: 0.55, rig: R(25.2, 57.2, 0.62, 44, 4, -0.18, 0.04), m: { dist: 0.45, sx: 0, sy: 0.17 }, view: { air: 0.3, trail: 0.3, sim: 0, rt: peak, st: sEnd, cols: 1, labels: 0.7, tally: 1 } },
      { at: 0.8, rig: R(25.2, 57.6, 0.58, 46, 10, -0.18, 0.04), m: { dist: 0.42, sx: 0, sy: 0.17 }, view: { air: 0.3, trail: 0.3, sim: 0, rt: peak, st: sEnd, cols: 1, labels: 0.7, tally: 1 } },
    ],
    // 8 · explore
    [
      { at: 0.3, rig: R(22.5, 61, 1.65, 24, -6, 0, 0.2), m: { dist: 1.8, sy: 0.24 }, view: { ...air, sim: 0, rt: peak, st: sEnd, cols: 1, labels: 1 } },
      { at: 0.85, rig: R(22.5, 62.6, 1.55, 28, 6, 0, 0.2), m: { dist: 1.7, sy: 0.24 }, view: { ...air, sim: 0, rt: peak + 20 * MIN, st: sEnd, cols: 1, labels: 1 } },
    ],
  ]
}
