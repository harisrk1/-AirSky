import { Vector3 } from 'three'
import { cloneRig, degPerPixel, lerpRig, type Rig } from './camera'
import { type Dataset, type DsName } from './data'
import { clamp, DEG, smoothstep } from './geo'
import { duration, pktDay, pktTime, thousands } from './format'
import { peakSpot, peakTime } from './story'
import type { View, World } from './world'

const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')

/** Reduced motion: instead of flying, the view cuts, behind a short dip of the canvas (also used between chapters). */
export function dip(el: HTMLElement) {
  el.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 420, easing: 'ease-out' })
}

/**
 * Free exploration: drag to turn the globe, pinch or scroll to zoom, right-drag (or two fingers)
 * to tilt and turn, scrub or play the timeline, switch between the real day and the simulation,
 * and tap a column, aircraft or ship to see what AIRSKY saw there.
 */

type Name = DsName

interface Ui {
  root: HTMLElement
  play: HTMLButtonElement
  scrub: HTMLInputElement
  clock: HTMLElement
  count: HTMLElement
  credit: HTMLElement
  dsButtons: HTMLButtonElement[]
  layerButtons: HTMLButtonElement[]
  moments: HTMLElement
  info: HTMLElement
  hint: HTMLElement
  simNote: HTMLElement
}

const PLAY_SPEED = 8 * 60 // data seconds per real second

export class Explore {
  active = false
  ds: Name = 'real'
  readonly time: Record<Name, number> = { real: 0, latest: 0, sim: 0 }
  // coverage is on from the start: a blank patch must never read as clear sky
  readonly on = { air: 1, cols: 1, ships: 1, gaps: 1 }
  private shown = { air: 1, cols: 1, ships: 1, gaps: 1, sim: 0, latest: 0, jump: 0, shipArcs: 0 }
  private target: Rig = { lat: 23, lon: 61, dist: 1.6, tilt: 20, heading: 0, sx: 0, sy: 0 }
  private rig: Rig = cloneRig(this.target)
  private readonly v: View
  private playing = false
  private vel = { n: 0, e: 0 }
  private readonly pointers = new Map<number, { x: number; y: number }>()
  private downAt = { x: 0, y: 0, moved: 0, button: 0 }
  private lastMove = 0
  private selected: { kind: 'air' | 'ship'; id: string } | null = null
  private interacted = false

  private readonly world: World
  private readonly ui: Ui
  private readonly data: () => Partial<Record<Name, Dataset>>

  constructor(world: World, ui: Ui, data: () => Partial<Record<Name, Dataset>>, view: View) {
    this.world = world
    this.ui = ui
    this.data = data
    this.v = { ...view, rig: cloneRig(view.rig) }
    this.bind()
  }

  // ---------------------------------------------------------------------------------------------- //
  private hideTimer = 0

  enter(from: View) {
    const d = this.data()
    this.active = true
    this.ds = from.sim > 0.5 && d.sim ? 'sim' : from.latest > 0.5 && d.latest ? 'latest' : 'real'
    this.time.real = from.rt || d.real?.start || 0
    this.time.sim = from.st || d.sim?.start || 0
    if (!this.time.latest && d.latest) this.time.latest = peakTime(d.latest)
    this.rig = { ...from.rig }
    // the explore view is centred: slide the globe back to the middle of the screen
    this.target = { ...from.rig, sx: 0, sy: 0, dist: clamp(from.rig.dist, 0.12, 3) }
    this.shown.sim = this.ds === 'sim' ? 1 : 0
    this.shown.latest = this.ds === 'latest' ? 1 : 0
    this.shown.air = this.on.air
    this.shown.cols = this.on.cols
    this.vel.n = this.vel.e = 0
    this.renderUi()
    clearTimeout(this.hideTimer)
    this.ui.root.hidden = false
    requestAnimationFrame(() => this.ui.root.classList.add('is-on'))
  }

  exit() {
    this.active = false
    this.playing = false
    this.select(null)
    this.ui.root.classList.remove('is-on')
    // fade out under the returning story, then leave the page
    clearTimeout(this.hideTimer)
    this.hideTimer = window.setTimeout(() => {
      if (!this.active) this.ui.root.hidden = true
    }, 400)
  }

  /** The current explore view; call once per frame. */
  frame(dt: number): View {
    const d = this.data()
    const ds = d[this.ds]
    if (this.playing && ds) {
      let t = this.time[this.ds] + dt * PLAY_SPEED * 1000
      if (t > ds.end) t = ds.start
      this.time[this.ds] = t
      this.syncScrub()
    }
    // inertia after a drag (none with reduced motion: the globe stops where it is let go)
    if (reduced.matches) this.vel.n = this.vel.e = 0
    if (this.pointers.size === 0 && (Math.abs(this.vel.n) > 1e-4 || Math.abs(this.vel.e) > 1e-4)) {
      this.target.lat = clamp(this.target.lat + this.vel.n * dt, -75, 75)
      this.target.lon += this.vel.e * dt
      const k = Math.exp(-dt * 3.2)
      this.vel.n *= k
      this.vel.e *= k
    }
    lerpRig(this.rig, this.target, reduced.matches ? 1 : 1 - Math.exp(-dt * 9), this.rig)
    const ease = 1 - Math.exp(-dt * 6)
    const s = this.shown
    s.air += (this.on.air - s.air) * ease
    s.cols += (this.on.cols - s.cols) * ease
    s.ships += (this.on.ships - s.ships) * ease
    s.gaps += (this.on.gaps - s.gaps) * ease
    s.sim += ((this.ds === 'sim' ? 1 : 0) - s.sim) * ease
    // which real day: held while the simulation is shown, so the cross-fade never flashes the other day
    if (this.ds !== 'sim') s.latest += ((this.ds === 'latest' ? 1 : 0) - s.latest) * ease

    // the jump arcs show themselves when the timeline is near them
    const day: 'real' | 'latest' = this.ds === 'latest' ? 'latest' : 'real'
    const mr = this.world.layers[day]?.moments
    const msim = this.world.layers.sim?.moments
    const near = (t: number, at: number, w: number) => smoothstep(w, w * 0.4, Math.abs(t - at))
    const jTarget = mr?.jump ? near(this.time[day], mr.jump.at + 4 * 60_000, 12 * 60_000) : 0
    const sTarget = msim?.shipSpoof ? near(this.time.sim, msim.shipSpoof.inc.start + 20 * 60_000, 40 * 60_000) : 0
    s.jump += (jTarget - s.jump) * ease
    s.shipArcs += (sTarget - s.shipArcs) * ease

    const v = this.v
    Object.assign(v.rig, this.rig)
    v.rt = this.time.real
    v.st = this.time.sim
    v.lt = this.time.latest
    v.sim = s.sim
    v.latest = s.latest
    v.air = s.air
    v.trail = 1
    v.cols = s.cols
    v.ships = s.ships
    // coverage in explore is context, not the subject: quieter than in the chapter about it
    v.clean = s.gaps * 0.7
    v.gaps = s.gaps * 0.5
    v.labels = 1
    v.jump = s.jump
    v.shipArcs = s.shipArcs
    v.fCells = 0
    v.fAir = this.selected?.kind === 'air' ? 1 : 0
    v.fShips = this.selected?.kind === 'ship' ? 1 : 0
    v.hud = 0
    return v
  }

  /** After the frame is drawn: update the readouts. */
  afterRender() {
    const ds = this.data()[this.ds]
    if (!ds) return
    const t = this.time[this.ds]
    // simulated data gets no calendar date
    this.ui.clock.textContent = this.ds === 'sim' ? `Simulation · ${pktTime(t)}` : `${pktDay(t)} · ${pktTime(t)} PKT`
    const n = this.world.degraded
    this.ui.count.textContent = `${thousands(n)} aircraft with degraded GPS`
  }

  // ---------------------------------------------------------------------------------------------- //
  private bind() {
    const c = this.world.canvas
    c.addEventListener('pointerdown', (e) => {
      if (!this.active) return
      c.setPointerCapture(e.pointerId)
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      this.downAt = { x: e.clientX, y: e.clientY, moved: 0, button: e.button }
      this.vel.n = this.vel.e = 0
      this.firstTouch()
    })
    c.addEventListener('pointermove', (e) => {
      if (!this.active || !this.pointers.has(e.pointerId)) return
      const prev = this.pointers.get(e.pointerId)!
      const now = performance.now()
      const dtm = Math.max(1, now - this.lastMove) / 1000
      this.lastMove = now
      if (this.pointers.size === 1) {
        const dx = e.clientX - prev.x
        const dy = e.clientY - prev.y
        this.downAt.moved += Math.abs(dx) + Math.abs(dy)
        if (this.downAt.button === 2 || e.shiftKey || e.ctrlKey || e.altKey) this.turn(dx, dy)
        else this.pan(dx, dy, dtm)
      } else if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()]
        const other = a === prev ? b : a
        const before = { span: Math.hypot(prev.x - other.x, prev.y - other.y), ang: Math.atan2(prev.y - other.y, prev.x - other.x), my: (prev.y + other.y) / 2 }
        const after = { span: Math.hypot(e.clientX - other.x, e.clientY - other.y), ang: Math.atan2(e.clientY - other.y, e.clientX - other.x), my: (e.clientY + other.y) / 2 }
        if (before.span > 10 && after.span > 10) this.zoom(before.span / after.span)
        let da = after.ang - before.ang
        if (da > Math.PI) da -= 2 * Math.PI
        if (da < -Math.PI) da += 2 * Math.PI
        this.target.heading -= da / DEG
        this.target.tilt = clamp(this.target.tilt + (after.my - before.my) * 0.15, 0, 72)
        this.downAt.moved += 10
      }
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    })
    const up = (e: PointerEvent) => {
      if (!this.pointers.has(e.pointerId)) return
      this.pointers.delete(e.pointerId)
      if (this.active && this.downAt.moved < 6 && e.type === 'pointerup') this.pick(e.clientX, e.clientY)
      if (performance.now() - this.lastMove > 80) this.vel.n = this.vel.e = 0
    }
    c.addEventListener('pointerup', up)
    c.addEventListener('pointercancel', up)
    c.addEventListener('contextmenu', (e) => this.active && e.preventDefault())
    c.addEventListener(
      'wheel',
      (e) => {
        if (!this.active) return
        e.preventDefault()
        const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1
        this.zoom(Math.exp(clamp(e.deltaY * k, -200, 200) * 0.0016))
        this.firstTouch()
      },
      { passive: false },
    )
    window.addEventListener('keydown', (e) => {
      if (!this.active || e.metaKey || e.ctrlKey) return
      const tag = (e.target as HTMLElement).tagName
      if (tag === 'INPUT' && e.key !== 'Escape') return
      const step = degPerPixel(this.target, this.world.size.h, this.world.size.w / this.world.size.h) * 60
      const keys: Record<string, () => void> = {
        ArrowLeft: () => (this.target.lon -= step / Math.cos(this.target.lat * DEG)),
        ArrowRight: () => (this.target.lon += step / Math.cos(this.target.lat * DEG)),
        ArrowUp: () => (this.target.lat = clamp(this.target.lat + step, -75, 75)),
        ArrowDown: () => (this.target.lat = clamp(this.target.lat - step, -75, 75)),
        '+': () => this.zoom(0.8),
        '=': () => this.zoom(0.8),
        '-': () => this.zoom(1.25),
        ' ': () => this.togglePlay(),
      }
      const f = keys[e.key]
      if (f && !(e.key === ' ' && tag === 'BUTTON')) {
        e.preventDefault()
        f()
        this.firstTouch()
      }
    })

    this.ui.play.addEventListener('click', () => this.togglePlay())
    this.ui.scrub.addEventListener('input', () => {
      const ds = this.data()[this.ds]
      if (!ds) return
      this.playing = false
      this.time[this.ds] = ds.start + Number(this.ui.scrub.value) * 60_000
      this.renderPlay()
    })
    for (const b of this.ui.dsButtons) {
      b.addEventListener('click', () => {
        const name = b.dataset.ds as Name
        if (!this.data()[name] || name === this.ds) return
        this.ds = name
        this.select(null)
        this.renderUi()
        const m = this.momentsFor(name)[0]
        if (m) this.go(m.rig, m.time)
      })
    }
    for (const b of this.ui.layerButtons) {
      b.addEventListener('click', () => {
        const k = b.dataset.layer as keyof Explore['on']
        this.on[k] = this.on[k] ? 0 : 1
        b.setAttribute('aria-pressed', String(!!this.on[k]))
      })
    }
    this.ui.info.querySelector('button')?.addEventListener('click', () => this.select(null))
  }

  private firstTouch() {
    if (this.interacted) return
    this.interacted = true
    this.ui.hint.classList.add('is-gone')
  }

  private pan(dx: number, dy: number, dts: number) {
    const r = this.target
    const { w, h } = this.world.size
    const dd = degPerPixel(r, h, w / h)
    const hd = r.heading * DEG
    const ty = 1 / Math.max(0.5, Math.cos(r.tilt * DEG))
    const dN = (dx * Math.sin(hd) + dy * ty * Math.cos(hd)) * dd
    const dE = (-dx * Math.cos(hd) + dy * ty * Math.sin(hd)) * dd / Math.max(0.2, Math.cos(r.lat * DEG))
    r.lat = clamp(r.lat + dN, -75, 75)
    r.lon += dE
    const k = 0.35
    this.vel.n = this.vel.n * (1 - k) + (dN / dts) * k
    this.vel.e = this.vel.e * (1 - k) + (dE / dts) * k
  }

  private turn(dx: number, dy: number) {
    this.target.heading -= dx * 0.3
    this.target.tilt = clamp(this.target.tilt + dy * 0.25, 0, 72)
  }

  private zoom(f: number) {
    this.target.dist = clamp(this.target.dist * f, 0.045, 5.5)
  }

  private go(rig: Rig, time?: number) {
    this.target = { ...rig, sx: 0, sy: 0 }
    if (reduced.matches) dip(this.world.renderer.domElement)
    this.vel.n = this.vel.e = 0
    if (time !== undefined) {
      this.time[this.ds] = time
      this.syncScrub()
    }
  }

  private togglePlay() {
    this.playing = !this.playing
    this.renderPlay()
  }

  private renderPlay() {
    this.ui.play.setAttribute('aria-pressed', String(this.playing))
    this.ui.play.setAttribute('aria-label', this.playing ? 'Pause' : 'Play')
    this.ui.play.classList.toggle('is-playing', this.playing)
  }

  private syncScrub() {
    const ds = this.data()[this.ds]
    if (!ds) return
    this.ui.scrub.value = String(Math.round((this.time[this.ds] - ds.start) / 60_000))
  }

  private renderUi() {
    const d = this.data()
    const ds = d[this.ds]
    if (ds) {
      this.ui.scrub.max = String(Math.round((ds.end - ds.start) / 60_000))
      this.syncScrub()
    }
    for (const b of this.ui.dsButtons) {
      const name = b.dataset.ds as Name
      b.setAttribute('aria-pressed', String(name === this.ds))
      b.disabled = !d[name]
    }
    const shipsBtn = this.ui.layerButtons.find((b) => b.dataset.layer === 'ships')
    if (shipsBtn) shipsBtn.hidden = this.ds !== 'sim'
    this.ui.simNote.hidden = this.ds !== 'sim'
    this.ui.credit.textContent =
      this.ds === 'sim' ? 'Aircraft and ships simulated · Land: Natural Earth' : 'Aircraft: adsb.lol (ODbL) · Land: Natural Earth'
    this.renderPlay()
    // moments to fly to
    this.ui.moments.replaceChildren(
      ...this.momentsFor(this.ds).map((m) => {
        const b = document.createElement('button')
        b.type = 'button'
        b.className = 'chip'
        b.textContent = m.label
        b.addEventListener('click', () => {
          this.go(m.rig, m.time)
          this.firstTouch()
        })
        return b
      }),
    )
  }

  private momentsFor(name: Name): { label: string; rig: Rig; time: number }[] {
    const L = this.world.layers[name]
    if (!L) return []
    const m = L.moments
    const out: { label: string; rig: Rig; time: number }[] = []
    const R = (lat: number, lon: number, dist: number, tilt: number, heading: number): Rig => ({ lat, lon, dist, tilt, heading, sx: 0, sy: 0 })
    if (name === 'latest') {
      const p = peakSpot(L.ds)
      out.push({ label: 'Busiest moment', rig: R(p.lat - 1, p.lon, 0.9, 40, 0), time: p.t })
      if (m.longest) out.push({ label: `Longest episode, ${duration((m.longest.end - m.longest.start) / 60_000)}`, rig: R(m.longest.lat - 0.3, m.longest.lon, 0.4, 55, -25), time: (m.longest.start + m.longest.end) / 2 })
      if (m.jump) out.push({ label: `${Math.round(m.jump.inc.nm ?? 0)} nm position jump`, rig: R((m.jump.from[0] + m.jump.to[0]) / 2 - 1, (m.jump.from[1] + m.jump.to[1]) / 2, 1.0, 34, 10), time: m.jump.at + 60_000 })
      out.push({ label: 'Whole region', rig: R(21, 62, 1.8, 10, 0), time: p.t })
    } else if (name === 'real') {
      out.push({ label: 'Busiest moment', rig: R(23.5, 60, 0.9, 40, 0), time: peakTime(L.ds) })
      if (m.longest) out.push({ label: `Longest episode, ${duration((m.longest.end - m.longest.start) / 60_000)}`, rig: R(m.longest.lat - 0.3, m.longest.lon, 0.4, 55, -25), time: (m.longest.start + m.longest.end) / 2 })
      if (m.jump) out.push({ label: `${Math.round(m.jump.inc.nm ?? 0)} nm position jump`, rig: R((m.jump.from[0] + m.jump.to[0]) / 2 - 1, (m.jump.from[1] + m.jump.to[1]) / 2, 1.0, 34, 10), time: m.jump.at + 60_000 })
    } else {
      if (m.confirm) out.push({ label: 'Confirmed by air and sea', rig: R(m.confirm.lat - 0.45, m.confirm.lon + 0.1, 0.22, 34, 6), time: m.confirm.start + 25 * 60_000 })
      if (m.shipSpoof) out.push({ label: `${m.shipSpoof.inc.n} ships at one false spot`, rig: R(m.shipSpoof.to[0] - 0.25, m.shipSpoof.to[1] + 0.1, 0.06, 50, -10), time: m.shipSpoof.inc.start + 15 * 60_000 })
      out.push({ label: 'Whole region', rig: R(21, 62, 1.8, 10, 0), time: peakTime(L.ds) })
    }
    return out
  }

  // ---------------------------------------------------------------------------------------------- //
  private pick(x: number, y: number) {
    const L = this.world.layers[this.ds]
    if (!L) return
    const rect = this.world.canvas.getBoundingClientRect()
    const px = x - rect.left
    const py = y - rect.top
    const cam = this.world.camera
    const { w, h } = this.world.size
    const p = new Vector3()
    const toCam = new Vector3()
    const nearest = (list: { pos: Vector3 }[], radius: number) => {
      let best = -1
      let bestD = radius
      list.forEach((it, i) => {
        toCam.copy(cam.position).sub(it.pos)
        if (toCam.dot(it.pos) <= 0) return
        p.copy(it.pos).project(cam)
        const d = Math.hypot((p.x * 0.5 + 0.5) * w - px, (-p.y * 0.5 + 0.5) * h - py)
        if (d < bestD) {
          bestD = d
          best = i
        }
      })
      return best
    }
    if (this.on.ships && L.ships) {
      const i = nearest(L.ships.visible, 14)
      if (i >= 0) return this.select({ kind: 'ship', id: L.ships.visible[i].track.id })
    }
    if (this.on.air) {
      const i = nearest(L.air.visible, 14)
      if (i >= 0) return this.select({ kind: 'air', id: L.air.visible[i].track.id })
    }
    if (this.on.cols) {
      const c = L.cols.pick(px, py, this.time[this.ds], cam, w, h, 26)
      if (c) {
        this.select(null)
        const lv = ['', 'Low', 'Medium', 'High'][c.level] ?? 'Low'
        return this.showInfo('GPS interference', [
          ['Level', lv],
          ['Aircraft affected', `${c.degraded} of ${c.total}`],
          ['Window', `15 min to ${pktTime(this.time[this.ds])} PKT`],
          ['Where', `${c.lat.toFixed(2)}°N, ${c.lon.toFixed(2)}°E`],
        ], 'One map cell, about 45 km across. Aircraft here reported lower GPS quality (NIC/NACp) than normal.')
      }
    }
    this.select(null)
  }

  private select(s: { kind: 'air' | 'ship'; id: string } | null) {
    this.selected = s
    for (const name of ['real', 'latest', 'sim'] as const) {
      const L = this.world.layers[name]
      if (!L) continue
      L.focusAir = new Set(s?.kind === 'air' ? [s.id] : L.moments.jump ? [L.moments.jump.track.id] : [])
      L.focusShips = new Set(s?.kind === 'ship' ? [s.id] : L.moments.shipSpoof?.tracks.map((t) => t.id) ?? [])
    }
    if (!s) {
      this.ui.info.hidden = true
      return
    }
    const L = this.world.layers[this.ds]!
    if (s.kind === 'air') {
      const v = L.air.visible.find((x) => x.track.id === s.id)
      const tr = v?.track
      if (!tr) return
      const alt = this.altAt(tr.id)
      this.showInfo(tr.label, [
        ['Type', tr.kind || 'Unknown'],
        ['Altitude', alt],
        ['GPS', v.flag ? 'Degraded' : 'Normal'],
        ['ICAO address', tr.id.toUpperCase()],
        ...(tr.emergency ? [['Squawk', 'Emergency'] as [string, string]] : []),
      ], this.ds === 'sim' ? 'Simulated aircraft.' : 'Position reports from adsb.lol (ODbL).', v.flag ? 'warn' : undefined)
    } else {
      const v = L.ships?.visible.find((x) => x.track.id === s.id)
      const tr = v?.track
      if (!tr) return
      this.showInfo(tr.label, [
        ['Type', tr.kind || 'Vessel'],
        ['MMSI', tr.id],
        ['Position', v.flag ? 'Spoofed' : 'Normal'],
      ], 'Simulated ship. No free live AIS feed covers this area.', v.flag ? 'warn' : undefined)
    }
  }

  private altAt(id: string): string {
    const L = this.world.layers[this.ds]
    const tr = L?.ds.aircraft.find((t) => t.id === id)
    if (!tr || !L) return 'Unknown'
    const t = (this.time[this.ds] - L.ds.file.t0) / L.ds.file.tu
    let k = 0
    while (k < tr.t.length - 1 && tr.t[k + 1] <= t) k++
    const fl = Math.round(tr.alt[k])
    return fl > 0 ? `FL${String(fl).padStart(3, '0')}` : 'On the ground'
  }

  private showInfo(title: string, rows: [string, string][], note: string, tone?: 'warn') {
    const box = this.ui.info
    box.querySelector('.info__title')!.textContent = title
    const dl = box.querySelector('dl')!
    dl.replaceChildren(
      ...rows.flatMap(([k, val]) => {
        const dt = document.createElement('dt')
        dt.textContent = k
        const dd = document.createElement('dd')
        dd.textContent = val
        if (tone && (val === 'Degraded' || val === 'Spoofed' || val === 'High' || val === 'Medium')) dd.className = 'is-warn'
        return [dt, dd]
      }),
    )
    box.querySelector('.info__note')!.textContent = note
    box.hidden = false
  }
}
