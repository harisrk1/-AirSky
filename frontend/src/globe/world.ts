import { Color, PerspectiveCamera, Scene, WebGLRenderer } from 'three'
import { applyRig, type Rig } from './camera'
import { biggestJump, type Dataset, type GlobeIncident, type Track } from './data'
import { Earth } from './earth'
import { smoothstep } from './geo'
import { Labels } from './labels'
import { Arc } from './layers/arcs'
import { Columns, Tiles } from './layers/cells'
import { AIRCRAFT_STYLE, LightsLayer, SHIP_STYLE } from './layers/lights'

/** Everything one frame needs to know. Story keyframes and the explore mode both produce these. */
export interface View {
  rig: Rig
  /** the story night's time, the simulation's time and the latest real day's time, ms */
  rt: number
  st: number
  lt: number
  /** 0 = a real day, 1 = simulation */
  sim: number
  /** which real day: 0 = the story's night, 1 = the latest published day */
  latest: number
  air: number
  trail: number
  cols: number
  clean: number
  gaps: number
  ships: number
  labels: number
  /** draw-in of the aircraft position-jump arc, 0..1 */
  jump: number
  /** draw-in of the ships' spoofed-position arcs, 0..1 */
  shipArcs: number
  /** focus strengths: the longest episode's cells, the jumping aircraft, the spoofed ships */
  fCells: number
  fAir: number
  fShips: number
  /** time readout at the bottom of the screen */
  hud: number
  /** 0: the columns show the moment; towards 1 they sum up the night, every flagged cell giving way to the incidents */
  tally: number
}

/** The incidents the story is built around, found in each dataset. */
export interface Moments {
  longest: GlobeIncident | null
  longestCells: Set<number>
  jump: { inc: GlobeIncident; track: Track; from: [number, number]; to: [number, number]; at: number } | null
  confirm: GlobeIncident | null
  shipSpoof: { inc: GlobeIncident; tracks: Track[]; to: [number, number] } | null
}

export function findMoments(ds: Dataset): Moments {
  const f = ds.file
  const byId = new Map(f.incidents.map((i) => [i.id, i]))
  const longest = f.facts.longest ? byId.get(f.facts.longest.id) ?? null : null
  let jump: Moments['jump'] = null
  const ji = f.facts.jump ? byId.get(f.facts.jump.id) : undefined
  if (ji?.ids?.length) {
    const track = ds.aircraft.find((t) => t.id === ji.ids![0])
    const j = track ? biggestJump(ds, track, ji.start - 600_000, ji.end + 600_000) : null
    if (track && j) jump = { inc: ji, track, ...j }
  }
  const confirm = f.incidents.filter((i) => i.type === 'cross_domain').sort((a, b) => b.conf - a.conf)[0] ?? null
  let shipSpoof: Moments['shipSpoof'] = null
  const ss = f.incidents.filter((i) => i.type === 'spoof_sea' && i.to).sort((a, b) => (b.n ?? 0) - (a.n ?? 0))[0]
  if (ss) {
    const ids = new Set(ss.ids ?? [])
    shipSpoof = { inc: ss, tracks: ds.ships.filter((t) => ids.has(t.id)), to: ss.to! }
  }
  return { longest, longestCells: new Set(longest?.cells ?? []), jump, confirm, shipSpoof }
}

export interface Layers {
  ds: Dataset
  moments: Moments
  air: LightsLayer
  ships: LightsLayer | null
  cols: Columns
  tiles: Tiles
  jumpArc: Arc | null
  shipArcs: Arc[]
  focusAir: Set<string>
  focusShips: Set<string>
}

const RED = new Color('#ff453a')
const ORANGE = new Color('#ff9f0a')

export class World {
  readonly renderer: WebGLRenderer
  readonly scene = new Scene()
  readonly camera = new PerspectiveCamera(30, 1, 0.001, 200)
  readonly earth: Earth
  readonly labels: Labels
  readonly layers: { real?: Layers; latest?: Layers; sim?: Layers } = {}
  /** the frame's degraded-aircraft count, for the time readout */
  degraded = 0
  private w = 1
  private h = 1
  private dpr: number
  private slowFrames = 0

  readonly canvas: HTMLCanvasElement

  constructor(canvas: HTMLCanvasElement, labelsEl: HTMLElement) {
    this.canvas = canvas
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' })
    this.renderer.setClearColor(0x000000, 1)
    this.dpr = Math.min(window.devicePixelRatio || 1, 2)
    this.renderer.setPixelRatio(this.dpr)
    this.earth = new Earth(this.dpr)
    this.scene.add(this.earth.group)
    this.labels = new Labels(labelsEl)
    this.resize()
  }

  resize() {
    this.w = Math.max(1, this.canvas.clientWidth)
    this.h = Math.max(1, this.canvas.clientHeight)
    this.renderer.setSize(this.w, this.h, false)
  }

  get size() {
    return { w: this.w, h: this.h }
  }

  addDataset(ds: Dataset) {
    const name = ds.file.ds
    const moments = findMoments(ds)
    const air = new LightsLayer(ds, ds.aircraft, AIRCRAFT_STYLE, this.dpr)
    const ships = ds.ships.length ? new LightsLayer(ds, ds.ships, SHIP_STYLE, this.dpr) : null
    const cols = new Columns(ds)
    const tiles = new Tiles(ds, this.dpr)
    const jumpArc = moments.jump ? new Arc(moments.jump.from, moments.jump.to, RED, 0.0011) : null
    const shipArcs: Arc[] = []
    if (moments.shipSpoof) {
      const { inc, tracks } = moments.shipSpoof
      for (const t of tracks) {
        const j = biggestJump(ds, t, inc.start - 1_800_000, inc.end + 600_000, moments.shipSpoof.to)
        if (j) shipArcs.push(new Arc(j.from, j.to, ORANGE, 0.00009))
      }
    }
    const L: Layers = {
      ds, moments, air, ships, cols, tiles, jumpArc, shipArcs,
      focusAir: new Set(moments.jump ? [moments.jump.track.id] : []),
      focusShips: new Set(moments.shipSpoof?.tracks.map((t) => t.id) ?? []),
    }
    this.scene.add(tiles.mesh, cols.glow, cols.mesh, air.points)
    if (ships) this.scene.add(ships.points)
    if (jumpArc) this.scene.add(jumpArc.group)
    for (const a of shipArcs) this.scene.add(a.group)
    this.layers[name] = L
    return L
  }

  /** How much the story copy covers each side of the screen, from where the rig slides the globe. */
  readonly avoid = { left: 0, right: 0, top: 0, bottom: 0, box: { x0: 0, y0: 0, x1: 0, y1: 0, a: 0 } }

  /** Draw one frame. */
  render(v: View, dt: number, narrow = false) {
    const sx = v.rig.sx
    this.avoid.left = narrow ? 0 : smoothstep(0.03, 0.12, sx)
    this.avoid.right = narrow ? 0 : smoothstep(0.03, 0.12, -sx)
    this.avoid.bottom = v.hud
    this.avoid.top = narrow ? smoothstep(0.04, 0.14, v.rig.sy) : smoothstep(0.15, 0.22, v.rig.sy)
    applyRig(this.camera, v.rig, this.w, this.h)
    this.earth.update(this.camera.position)
    for (const name of ['real', 'latest', 'sim'] as const) {
      const L = this.layers[name]
      if (!L) continue
      const k = name === 'sim' ? v.sim : (1 - v.sim) * (name === 'latest' ? v.latest : 1 - v.latest)
      const t = name === 'sim' ? v.st : name === 'latest' ? v.lt : v.rt
      L.air.update(t, v.air * k, v.trail, v.fAir > 0.01 ? L.focusAir : null, v.fAir)
      L.ships?.update(t, v.ships * k, v.trail, v.fShips > 0.01 ? L.focusShips : null, v.fShips)
      // columns keep their proportions when the camera comes in close
      L.cols.heightScale = Math.min(1, Math.max(0.3, v.rig.dist / 0.32))
      if (v.tally > 0.001) L.cols.summary(v.tally, v.cols * k)
      else L.cols.update(t, v.cols * k, v.fCells > 0.01 ? L.moments.longestCells : null, v.fCells)
      L.tiles.update(t, v.clean * k, v.gaps * k)
      const tu = L.tiles.mesh.material.uniforms
      this.renderer.getDrawingBufferSize(tu.uSize.value)
      tu.uAvoid.value.set(this.avoid.left, this.avoid.right, this.avoid.top)
      // the words' own box, in drawing-buffer pixels (y counted from the bottom, as the shader sees it)
      const bx = this.avoid.box
      const pr = this.renderer.getPixelRatio()
      tu.uBox.value.set(bx.x0 * pr, (this.h - bx.y1) * pr, bx.x1 * pr, (this.h - bx.y0) * pr)
      tu.uBoxA.value = bx.a
      L.jumpArc?.set(v.jump, k * Math.min(1, v.jump * 4))
      for (const a of L.shipArcs) a.set(v.shipArcs, k * Math.min(1, v.shipArcs * 3) * 0.9)
    }
    const main = v.sim > 0.5 ? this.layers.sim : v.latest > 0.5 ? this.layers.latest : this.layers.real
    this.degraded = main ? main.air.flaggedCount() : 0
    this.labels.update(this.camera, this.w, this.h, v.labels, v.rig.dist, this.avoid)
    this.renderer.render(this.scene, this.camera)
    this.adapt(dt)
  }

  /** Lower the resolution a step if frames keep running slow; never below 1x. */
  private adapt(dt: number) {
    if (dt > 0.024 && dt < 0.25) this.slowFrames++
    else this.slowFrames = Math.max(0, this.slowFrames - 1)
    if (this.slowFrames > 90 && this.dpr > 1) {
      this.dpr = Math.max(1, this.dpr - 0.25)
      this.renderer.setPixelRatio(this.dpr)
      this.resize()
      this.slowFrames = 0
      this.scene.traverse((o) => {
        const m = (o as { material?: { uniforms?: Record<string, { value: unknown }> } }).material
        if (m?.uniforms?.uPixelRatio) m.uniforms.uPixelRatio.value = this.dpr
      })
    }
  }
}
