import './setup'
import '@fontsource-variable/geist'
import './styles.css'
import { LinearSRGBColorSpace } from 'three'
import { cloneRig, lerpRig } from './camera'
import { type Dataset, type DsName, loadDataset } from './data'
import type { LandData } from './earth'
import landUrl from './assets/land.json?url'
import { dip, Explore } from './explore'
import { duration, pktDay, pktTime, thousands, withArticle } from './format'
import { buildShots, emptyView, Story } from './story'
import { type View, World } from './world'
import { wireSupport } from '../support'

const BASE = import.meta.env.BASE_URL
const root = document.documentElement
const $ = <T extends Element = HTMLElement>(s: string) => document.querySelector(s) as T
const $$ = <T extends Element = HTMLElement>(s: string) => [...document.querySelectorAll(s)] as T[]

const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
/** dev only: `?still` stops the hero's idle motion, so tools that wait for a page at rest can capture it */
const still = import.meta.env.DEV && new URLSearchParams(location.search).has('still')
const narrowQ = window.matchMedia('(max-aspect-ratio: 17/20)')

function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas')
    return !!c.getContext('webgl2')
  } catch {
    return false
  }
}

/** Put the numbers from the data into the copy, so the words always match the globe. */
function fillFacts(real: Dataset, world: World) {
  const m = world.layers.real?.moments
  const set = (k: string, v: string | null | undefined) => {
    if (v) for (const el of $$(`[data-fact="${k}"]`)) el.textContent = v
  }
  const L = m?.longest
  if (L) {
    set('longest-dur', duration((L.end - L.start) / 60_000))
    set('longest-area', withArticle(L.area))
  }
  set('episodes', thousands(real.file.facts.episodes))
  const flagged = new Set<number>()
  for (const fr of real.file.jam) for (let j = 0; j < fr.i.length; j += 4) flagged.add(fr.i[j])
  set('flagged-cells', thousands(flagged.size))
  const J = real.file.facts.jump
  if (J) {
    set('jump-nm', thousands(J.nm))
    set('jump-kt', thousands(J.kt))
    set('jump-callsign', J.callsign)
    set('jump-time', pktTime(J.start))
  }
  const sim = world.layers.sim?.moments
  if (sim?.shipSpoof) set('ships', String(sim.shipSpoof.inc.n))
  if (sim?.confirm) set('conf', String(Math.round(sim.confirm.conf * 100)))
}

function mixView(a: View, b: View, t: number, out: View) {
  lerpRig(a.rig, b.rig, t, out.rig)
  for (const k of Object.keys(a) as (keyof View)[]) {
    if (k === 'rig') continue
    out[k] = a[k] + (b[k] - a[k]) * t
  }
}

async function boot() {
  wireSupport()
  root.classList.add('js')
  const canvas = $<HTMLCanvasElement>('#globe')
  if (!hasWebGL()) {
    root.classList.remove('js')
    canvas.hidden = true
    $('.nogl').hidden = false
    return
  }

  const world = new World(canvas, $('#places'))
  if (import.meta.env.DEV) (window as unknown as { __airsky: World }).__airsky = world
  world.renderer.outputColorSpace = LinearSRGBColorSpace
  const sections = $$('[data-chapter]')
  const story = new Story(sections, sections.map((s) => s.querySelector('.copy') as HTMLElement))
  const veilL = $('.veil--l')
  const veilR = $('.veil--r')
  const hud = $('.hud')
  const hudTime = $('.hud__time')
  const hudCount = $('.hud__count')

  const datasets: Partial<Record<DsName, Dataset>> = {}
  const base = emptyView({ lat: 21, lon: 61, dist: 4.6, tilt: 0, heading: 0, sx: 0, sy: 0.27 })
  const explore = new Explore(
    world,
    {
      root: $('#explore'),
      play: $<HTMLButtonElement>('.dock__play'),
      scrub: $<HTMLInputElement>('.dock__scrub input'),
      clock: $('.dock__clock'),
      count: $('.dock__count'),
      credit: $('.dock__credit'),
      dsButtons: $$<HTMLButtonElement>('.seg button'),
      layerButtons: $$<HTMLButtonElement>('.toggles button'),
      moments: $('.explore__moments'),
      info: $('.info'),
      hint: $('.explore__hint'),
      simNote: $('.explore__simnote'),
    },
    () => datasets,
    base,
  )

  let land: LandData
  try {
    const [l, real] = await Promise.all([
      fetch(landUrl).then((r) => {
        if (!r.ok) throw new Error(`land ${r.status}`)
        return r.json() as Promise<LandData>
      }),
      loadDataset('real', BASE),
    ])
    land = l
    datasets.real = real
  } catch (e) {
    console.error(e)
    $('.nogl p').textContent = 'The globe’s data could not be loaded. Check your connection and reload, or open the 2D map.'
    $('.nogl').hidden = false
    return
  }
  const real = datasets.real
  const big = Math.min(window.screen.width, window.screen.height) * (window.devicePixelRatio || 1) > 1100
  world.earth.setLand(land, big ? 4096 : 2048)
  world.addDataset(real)
  story.setShots(buildShots(real, world.layers.real!.moments, null, null))
  fillFacts(real, world)

  loadDataset('sim', BASE)
    .then((sim) => {
      datasets.sim = sim
      world.addDataset(sim)
      story.setShots(buildShots(real, world.layers.real!.moments, sim, world.layers.sim!.moments))
      fillFacts(real, world)
      for (const b of $$<HTMLButtonElement>('.seg button')) b.disabled = !datasets[b.dataset.ds as DsName]
    })
    .catch((e) => console.error('simulation data', e))

  // The newest published day of real data, rebuilt every morning. Fetched only when the globe is first
  // explored, so the story never waits for it; if it is not there, its button goes away.
  const latestBtn = $<HTMLButtonElement>('.seg [data-ds="latest"]')
  let latestAsked = false
  const wantLatest = location.hash === '#latest'
  const loadLatest = () => {
    if (latestAsked) return
    latestAsked = true
    loadDataset('latest', BASE)
      .then((ds) => {
        datasets.latest = ds
        world.addDataset(ds)
        const day = new Date(ds.start)
        const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10) === day.toISOString().slice(0, 10)
        latestBtn.textContent = yesterday ? 'Yesterday' : pktDay(ds.start)
        latestBtn.title = `Real data from ${pktDay(ds.start)} ${day.getUTCFullYear()}, ${pktTime(ds.start)} to ${pktTime(ds.end)} PKT: the newest day published, refreshed daily.`
        latestBtn.disabled = false
        // the game's "explore that day" link lands here with #latest
        if (wantLatest) latestBtn.click()
      })
      .catch((e) => {
        console.warn('latest day not available', e)
        latestBtn.remove()
      })
  }

  // ------------------------------------------------------------------------------------------ //
  let last = performance.now()
  let pS = story.position(window.scrollY, window.innerHeight)
  const DRIFT_RATE = 90 // data seconds per second
  const DRIFT_CAP = 30 * 60 // data seconds
  // (in `still` mode, park the idle clock mid-loop, where the aircraft are fully shown)
  let driftClock = still ? DRIFT_CAP / 2 / DRIFT_RATE : 0
  let intro = reduced.matches || still ? 1 : 0
  let blend = 0 // 0 = story, 1 = explore
  let lastChapter = -1
  const shown = emptyView(cloneRig(base.rig))
  const held = cloneRig(base.rig)
  const introRig = { lat: 8, lon: 22, dist: 9, tilt: 0, heading: 0, sx: 0, sy: 0.27 }

  const tick = (now: number) => {
    const dt = Math.min(0.1, (now - last) / 1000)
    last = now
    const vh = window.innerHeight
    const narrow = narrowQ.matches
    const pRaw = story.position(window.scrollY, vh)
    // The words fade with the real scroll position, because they physically move with it (sticky);
    // the scene follows a damped copy, so wheel steps glide, tight enough to stay with the words.
    if (blend < 1) story.updateCopy(pRaw, dt)
    pS = reduced.matches ? pRaw : pS + (pRaw - pS) * (1 - Math.exp(-dt * 6.5))
    let fr
    if (reduced.matches) {
      // no camera flights: hold each chapter's shot and cut between them
      const c = Math.min(story.chapters - 1, Math.floor(pRaw))
      Object.assign(held, story.frame(c + 0.5, narrow).view.rig)
      fr = story.frame(pRaw, narrow)
      Object.assign(fr.view.rig, held)
      if (c !== lastChapter && lastChapter >= 0) dip(canvas)
      lastChapter = c
    } else {
      fr = story.frame(pS, narrow)
    }
    const v = fr.view

    // hero life: time runs on by itself and the planet sways a little
    if (!reduced.matches && !still && fr.drift > 0.001) driftClock += dt * fr.drift
    const phase = (driftClock * DRIFT_RATE) % DRIFT_CAP
    const wrapFade = Math.min(1, phase / 40, (DRIFT_CAP - phase) / 40)
    v.rt += phase * 1000 * fr.drift
    v.air *= 1 - fr.drift * (1 - wrapFade)
    if (!reduced.matches && !still) v.rig.lon += Math.sin(now / 1000 / 13) * 2.2 * fr.sway

    // the opening: the planet swings in from deep space
    if (intro < 1) {
      intro = Math.min(1, intro + dt / 3.2)
      const k = 1 - (1 - intro) ** 4
      lerpRig(introRig, v.rig, k, v.rig)
    }

    // explore mode cross-fades with the story
    const target = explore.active ? 1 : 0
    if (reduced.matches) {
      if (blend !== target) dip(canvas)
      blend = target
    } else {
      blend += (target - blend) * (1 - Math.exp(-dt * 4))
      if (Math.abs(target - blend) < 0.001) blend = target
    }
    let out: View = v
    if (blend > 0) {
      const ev = explore.frame(dt)
      mixView(v, ev, blend, shown)
      out = shown
    }

    const tb = story.textBox
    Object.assign(world.avoid.box, tb, { a: tb.a * (1 - blend) })
    world.render(out, dt, narrow)
    veilL.style.opacity = String(Math.round(world.avoid.left * (1 - blend) * 100) / 100)
    veilR.style.opacity = String(Math.round(world.avoid.right * (1 - blend) * 100) / 100)
    if (explore.active) explore.afterRender()

    // the time readout
    const hudA = out.hud * (1 - blend)
    hud.style.opacity = String(Math.round(hudA * 100) / 100)
    if (hudA > 0.01) {
      const simNow = out.sim > 0.5
      const t = simNow ? out.st : out.rt
      hudTime.textContent = simNow ? `Simulation · ${pktTime(t)}` : `${pktDay(t)} · ${pktTime(t)} PKT`
      hudCount.textContent = `${thousands(world.degraded)} aircraft with degraded GPS`
      hud.classList.toggle('is-sim', simNow)
    }
    requestAnimationFrame(tick)
  }

  // first frame drawn → fade the planet in
  requestAnimationFrame((t) => {
    last = t
    tick(t)
    requestAnimationFrame(() => root.classList.add('is-ready'))
  })

  // ------------------------------------------------------------------------------------------ //
  let savedScroll = 0
  const enter = () => {
    if (explore.active) return
    savedScroll = window.scrollY
    const fr = story.frame(pS, narrowQ.matches)
    root.classList.add('exploring')
    loadLatest()
    explore.enter(fr.view)
    if (location.hash !== '#explore') history.replaceState(null, '', '#explore')
    $<HTMLButtonElement>('[data-back]').focus({ preventScroll: true })
  }
  const leave = () => {
    if (!explore.active) return
    explore.exit()
    root.classList.remove('exploring')
    window.scrollTo({ top: savedScroll, behavior: 'instant' })
    history.replaceState(null, '', location.pathname + location.search)
  }
  for (const b of $$('[data-explore]')) b.addEventListener('click', enter)
  $('[data-back]').addEventListener('click', leave)
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && explore.active) {
      if (!$('.info').hidden) $<HTMLButtonElement>('.info__close').click()
      else leave()
    }
  })
  window.addEventListener('hashchange', () => (location.hash === '#explore' ? enter() : leave()))
  if (location.hash === '#explore' || wantLatest) enter()

  const onResize = () => {
    world.resize()
    story.measure()
  }
  window.addEventListener('resize', onResize)
  new ResizeObserver(() => story.measure()).observe(document.body)
  document.fonts?.ready.then(() => story.measure())

  // smooth anchor jumps to the top
  $('.bar__mark').addEventListener('click', (e) => {
    e.preventDefault()
    if (explore.active) leave()
    window.scrollTo({ top: 0, behavior: reduced.matches ? 'auto' : 'smooth' })
  })
}

void boot()
