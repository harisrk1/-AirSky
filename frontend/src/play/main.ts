import '../globe/setup'
import '@fontsource-variable/geist'
import '../globe/styles.css'
import './play.css'
import { Color, Group, LinearSRGBColorSpace, Mesh, Vector3 } from 'three'
import { applyRig, cloneRig, fovFor, lerpRig, type Rig } from '../globe/camera'
import type { LandData } from '../globe/earth'
import landUrl from '../globe/assets/land.json?url'
import { duration } from '../globe/format'
import { clamp, DEG, easeInOutCubic, latLonToVec3, smoothstep, vec3ToLatLon } from '../globe/geo'
import { Arc } from '../globe/layers/arcs'
import { World } from '../globe/world'
import {
  explain, frame, type GameFile, isHit, km, LETTERS, MAX_POINTS, pkt, practiceSet, rank, type Round, roundPoints,
  shareText, spoofPoints, thousands, trackAt, zonePoints,
} from './game'
import { Cells, Field, NORMAL, Path, Stage } from './layers'
import { wireSupport } from '../support'

/**
 * Spot the spoof: five rounds on the globe, from a real day. The camera flies to each round; a spoof
 * round plays four flight paths and asks which one reports a false position; a zone round shows every aircraft at one
 * moment and asks where GPS is failing. The answer is what AIRSKY's own detectors found.
 */

const BASE = import.meta.env.BASE_URL
const root = document.documentElement
const $ = <T extends Element = HTMLElement>(s: string, el: ParentNode = document) => el.querySelector(s) as T
const $$ = <T extends Element = HTMLElement>(s: string) => [...document.querySelectorAll(s)] as T[]
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
const narrowQ = window.matchMedia('(max-aspect-ratio: 17/20)')

const PLAY_S = 7 // a 14-minute spoof round plays in seven seconds
const FLY_S = 1.9
const STORE = 'airsky.play.v1'
const SITE = 'https://harisrk1.github.io/-AirSky/play/'

const RED = new Color('#ff453a')
const WHITE = new Color('#ffffff')

type Src = 'latest' | 'real'
type Played = Round & { src: Src }
interface Saved {
  daily: Record<string, { points: number[] }>
}

function load(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) || '') as Saved
    if (s && typeof s === 'object' && s.daily) return s
  } catch {
    /* first visit, or storage is off */
  }
  return { daily: {} }
}
function save(s: Saved) {
  try {
    localStorage.setItem(STORE, JSON.stringify(s))
  } catch {
    /* private mode: the score simply isn't kept */
  }
}

function hasWebGL(): boolean {
  try {
    return !!document.createElement('canvas').getContext('webgl2')
  } catch {
    return false
  }
}

async function getGame(src: Src): Promise<GameFile | null> {
  try {
    const r = await fetch(`${BASE}demo/${src}/game.json`)
    if (!r.ok) return null
    const g = (await r.json()) as GameFile
    return g.rounds?.length ? g : null
  } catch {
    return null
  }
}

function disposeGroup(g: Group) {
  g.traverse((o) => {
    const m = o as Mesh
    m.geometry?.dispose()
    const mat = m.material
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose())
    else mat?.dispose()
  })
}

/** "yesterday" when the data is from yesterday, otherwise its date */
function dayWord(day: string): string {
  const y = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
  return day === y ? 'yesterday’s' : 'the'
}

async function boot() {
  wireSupport()
  const canvas = $<HTMLCanvasElement>('#globe')
  if (!hasWebGL()) {
    canvas.hidden = true
    $('.nogl').hidden = false
    $('#game').hidden = true
    return
  }
  root.classList.add('js')
  const world = new World(canvas, $('#places'))
  world.renderer.outputColorSpace = LinearSRGBColorSpace
  if (import.meta.env.DEV) (window as unknown as { __play: unknown }).__play = { world }
  const stage = new Stage()
  world.scene.add(stage.group)

  const [land, latest, real] = await Promise.all([
    fetch(landUrl).then((r) => (r.ok ? (r.json() as Promise<LandData>) : null)).catch(() => null),
    getGame('latest'),
    getGame('real'),
  ])
  if (land) {
    const big = Math.min(window.screen.width, window.screen.height) * (window.devicePixelRatio || 1) > 1100
    world.earth.setLand(land, big ? 4096 : 2048)
  }

  // ---------------------------------------------------------------------------------------- state
  const daily: { file: GameFile; src: Src } | null = latest ? { file: latest, src: 'latest' } : real ? { file: real, src: 'real' } : null
  const store = load()
  let mode: 'daily' | 'practice' = 'daily'
  let rounds: Played[] = []
  let idx = 0
  let points: number[] = []
  type Phase = 'intro' | 'round' | 'reveal' | 'result'
  let phaseNow: Phase = 'intro'
  root.dataset.phase = phaseNow
  const setPhase = (p: Phase) => {
    phaseNow = p
    root.dataset.phase = p
  }
  let practiceSeed = (Date.now() / 1000) | 0

  // camera
  const introRig: Rig = { lat: 15, lon: 62, dist: 1.8, tilt: 0, heading: 0, sx: 0, sy: narrowQ.matches ? 0.34 : 0.5 }
  let rig = cloneRig(introRig)
  let flyFrom = cloneRig(introRig)
  let flyTo = cloneRig(introRig)
  let flyT = 1
  let flyDur = FLY_S
  let idle = 0

  // the round on screen
  let paths: Path[] = []
  let field: Field | null = null
  let cells: Cells | null = null
  let arc: Arc | null = null
  let now = 0 // seconds into a spoof round
  let playing = false
  let pick = -1
  let guess: [number, number] | null = null
  let revealT = 0
  let showT = 0
  const chips: [number, number, number, number][] = [] // tag boxes placed this frame
  const chipW = [30, 30, 30, 30] // tag widths: a letter while asking, letter and call sign after

  // --------------------------------------------------------------------------------------- the DOM
  const intro = $('[data-screen="intro"]')
  const card = $('[data-screen="round"]')
  const result = $('[data-screen="result"]')
  const ask = $('.card__ask', card)
  const answer = $('.card__answer', card)
  const choices = $('.choices', card)
  const replayBtn = $<HTMLButtonElement>('[data-replay]')
  const lockBtn = $<HTMLButtonElement>('[data-lock]')
  const startBtn = $<HTMLButtonElement>('[data-start]')
  const clock = $('.clock', card)
  const hud = $('.hudtop')
  const marks = $('#marks')
  const tags: HTMLElement[] = []
  for (let i = 0; i < 4; i++) {
    const t = document.createElement('div')
    t.className = 'tag'
    t.innerHTML = `<i class="tag__dot"></i><span class="tag__chip"><b>${LETTERS[i]}</b><span class="tag__cs"></span></span>`
    t.hidden = true
    t.addEventListener('click', () => choose(i))
    marks.appendChild(t)
    tags.push(t)
  }
  const mk = (cls: string) => {
    const el = document.createElement('div')
    el.className = cls
    el.hidden = true
    marks.appendChild(el)
    return el
  }
  const guessMark = mk('pin pin--guess')
  const centreMark = mk('pin pin--answer')
  const kmLabel = mk('kmlabel')
  const jumpLabel = mk('kmlabel kmlabel--jump')

  const show = (el: HTMLElement, on: boolean) => {
    if (on) {
      el.hidden = false
      requestAnimationFrame(() => el.classList.add('is-on'))
    } else {
      el.classList.remove('is-on')
      el.hidden = true
    }
  }

  // ----------------------------------------------------------------------------------- intro copy
  if (daily) {
    $('[data-dayword]').textContent = dayWord(daily.file.day)
    for (const el of $$('[data-daylabel]')) el.textContent = daily.file.label
    const done = store.daily[daily.file.day]
    startBtn.disabled = false
    startBtn.textContent = done && mode === 'daily' ? 'See your score' : 'Play today’s five'
    if (done) {
      const total = done.points.reduce((a, b) => a + b, 0)
      const p = $('.intro__done')
      p.textContent = `You scored ${thousands(total)} on ${daily.file.label}. New rounds come every morning.`
      p.hidden = false
    }
    for (const b of $$<HTMLButtonElement>('[data-practice]')) b.hidden = false
  } else {
    startBtn.textContent = 'No rounds today'
    $('.intro__done').textContent = 'Today’s rounds could not be loaded. Check your connection and reload.'
    $('.intro__done').hidden = false
  }
  if (daily) {
    $<HTMLAnchorElement>('[data-mapday]').href = `${BASE}?data=${daily.src}`
    $<HTMLAnchorElement>('[data-globeday]').href = `${BASE}3d/${daily.src === 'latest' ? '#latest' : '#explore'}`
  }
  root.classList.add('is-ready')

  // ---------------------------------------------------------------------------------------- flow
  const flyToRig = (r: Rig, dur = FLY_S) => {
    flyDur = dur
    flyFrom = cloneRig(rig)
    flyTo = cloneRig(r)
    flyT = reduced.matches ? 1 : 0
    if (reduced.matches) {
      rig = cloneRig(r)
      // a cut between places dips to dark; a small re-frame on the reveal just happens
      if (dur === FLY_S) canvas.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 420, easing: 'ease-out' })
    }
  }

  const clearRound = () => {
    stage.clear()
    paths = []
    field = null
    cells = null
    arc = null
    for (const t of tags) {
      t.hidden = true
      t.className = 'tag'
      $('.tag__cs', t).textContent = ''
    }
    chipW.fill(30)
    for (const m of [guessMark, centreMark, kmLabel, jumpLabel]) m.hidden = true
    pick = -1
    guess = null
    revealT = 0
    showT = 0
  }

  const unitsPerPx = (r: Rig) => {
    const { w, h } = world.size
    return (2 * r.dist * Math.tan((fovFor(w / h) / 2) * DEG)) / h
  }

  /** the rig that fits a round into the band between the score line and the top of the card */
  const fitRig = (r: Round) => {
    const { w, h } = world.size
    const top = hud.getBoundingClientRect().bottom + 14
    const box = card.getBoundingClientRect()
    const cardTop = card.hidden ? h * 0.62 : box.top - (card.classList.contains('is-on') ? 0 : 14)
    const bottom = Math.max(top + h * 0.25, cardTop - 22)
    const free = { h: (bottom - top) / h, w: narrowQ.matches ? 0.76 : 0.8, y: ((top + bottom) / 2 - h / 2) / h }
    return frame(roundPoints(r), w / h, free)
  }

  const startGame = (m: 'daily' | 'practice') => {
    if (!daily) return
    mode = m
    if (m === 'daily') {
      const done = store.daily[daily.file.day]
      rounds = daily.file.daily.map((i) => ({ ...daily.file.rounds[i], src: daily.src }) as Played)
      if (done) {
        points = done.points
        show(intro, false)
        showResult()
        return
      }
    } else {
      const files = [real && { f: real, src: 'real' as Src }, latest && { f: latest, src: 'latest' as Src }].filter(Boolean) as { f: GameFile; src: Src }[]
      const exclude = new Set(daily.file.daily.map((i) => daily.file.rounds[i].id))
      const src = new Map<string, Src>()
      for (const { f, src: s } of files) for (const r of f.rounds) src.set(r.id, s)
      practiceSeed += 7919
      rounds = practiceSet(files.map((x) => x.f), exclude, practiceSeed).map((r) => ({ ...r, src: src.get(r.id) ?? 'real' }) as Played)
    }
    points = []
    idx = 0
    show(intro, false)
    show(result, false)
    startRound()
  }

  const startRound = () => {
    clearRound()
    const r = rounds[idx]
    setPhase('round')
    ask.hidden = false
    answer.hidden = true
    hud.hidden = false
    $('.hudtop__round').textContent = `${mode === 'practice' ? 'Practice · ' : ''}Round ${idx + 1} of ${rounds.length}`
    $('.hudtop__score').textContent = `${thousands(points.reduce((a, b) => a + b, 0))} points`
    choices.replaceChildren()
    if (r.kind === 'spoof') {
      now = 0
      playing = false
      $('.card__kicker', card).textContent = `Round ${idx + 1} · Spoofing · ${pkt(r.t0)} PKT`
      $('.card__q', card).textContent = 'Which aircraft’s position is false?'
      $('.card__hint', card).textContent = 'Watch the four paths. One reports a place no aircraft could reach in time.'
      r.tracks.forEach((_t, i) => {
        const b = document.createElement('button')
        b.type = 'button'
        b.className = 'choice'
        b.innerHTML = `<b>${LETTERS[i]}</b>`
        b.setAttribute('aria-label', `Aircraft ${LETTERS[i]}`)
        b.addEventListener('click', () => choose(i))
        choices.appendChild(b)
      })
      replayBtn.hidden = false
      lockBtn.hidden = true
      choices.hidden = false
    } else {
      $('.card__kicker', card).textContent = `Round ${idx + 1} · Interference · ${pkt(r.t)} PKT`
      $('.card__q', card).textContent = 'Where is GPS failing?'
      $('.card__hint', card).innerHTML =
        'Each dot is an aircraft. <span class="amber">Amber</span> ones report poor GPS. Tap the middle of the trouble.'
      replayBtn.hidden = true
      lockBtn.hidden = false
      lockBtn.disabled = true
      choices.hidden = true
    }
    clock.textContent = ''
    show(card, true)
    card.querySelector<HTMLElement>('.card__q')?.focus({ preventScroll: true })

    // now the card has its size: frame the round in the space above it, and draw it at that scale
    const target = fitRig(r)
    flyToRig(target)
    if (r.kind === 'spoof') {
      const px = unitsPerPx(target)
      paths = r.tracks.map((t) => {
        const p = new Path(t, Math.max(px * 2.4, 0.00002))
        return stage.add(p, p.mesh)
      })
    } else {
      const f = new Field(r.aircraft, [r.centre[0], r.centre[1]], world.renderer.getPixelRatio())
      field = stage.add(f, f.points)
      const c = new Cells(r.cells)
      cells = stage.add(c, c.mesh)
    }
  }

  const choose = (i: number) => {
    const r = rounds[idx]
    if (phaseNow !== 'round' || r.kind !== 'spoof') return
    pick = i
    reveal()
  }

  const lockIn = () => {
    const r = rounds[idx]
    if (phaseNow !== 'round' || r.kind !== 'zone' || !guess) return
    reveal()
  }

  const reveal = () => {
    const r = rounds[idx]
    setPhase('reveal')
    revealT = 0
    let p = 0
    const verdict = $('.verdict', card)
    const why = $('.why', card)
    const notes = $('.notes', card)
    notes.replaceChildren()
    if (r.kind === 'spoof') {
      p = spoofPoints(pick, r.answer)
      now = Math.max(now, r.dur)
      const ex = explain(r)
      verdict.textContent = p ? `Right. +${thousands(p)}` : `Not this time. It was ${LETTERS[r.answer]}.`
      verdict.className = `verdict ${p ? 'is-right' : 'is-wrong'}`
      why.textContent = ex.answer
      for (const n of ex.notes) {
        const li = document.createElement('li')
        li.textContent = n
        notes.appendChild(li)
      }
      r.tracks.forEach((t, i) => {
        const tag = tags[i]
        $('.tag__cs', tag).textContent = ` ${t.cs}`
        chipW[i] = $('.tag__chip', tag).offsetWidth || 96
        tag.classList.toggle('is-answer', i === r.answer)
        tag.classList.toggle('is-miss', i === pick && i !== r.answer)
      })
      const width = unitsPerPx(flyTo) * 2.2
      arc = new Arc(r.jump.from, r.jump.to, RED, Math.max(width, 0.00002))
      stage.add({ dispose: () => disposeGroup(arc!.group) }, arc.group)
      jumpLabel.textContent = `${thousands(r.jump.nm)} nm in ${thousands(r.jump.s)} s`
    } else {
      const g = guess!
      const d = km(g, r.centre)
      p = zonePoints(d)
      verdict.textContent = d < 40 ? `Bullseye. +${thousands(p)}` : `${thousands(d)} km off. +${thousands(p)}`
      verdict.className = `verdict ${isHit(p) ? 'is-right' : 'is-wrong'}`
      why.textContent =
        `GPS was failing over ${r.area} at ${pkt(r.t)} PKT: ${thousands(r.degraded)} aircraft there reported degraded GPS, ` +
        `and the episode lasted ${duration(r.min)}.`
      const li = document.createElement('li')
      li.textContent = 'AIRSKY calls an area jammed only when several aircraft agree, so one faulty receiver can’t raise the alarm.'
      notes.appendChild(li)
      arc = new Arc(g, r.centre, WHITE, Math.max(unitsPerPx(flyTo) * 1.6, 0.00002))
      stage.add({ dispose: () => disposeGroup(arc!.group) }, arc.group)
      kmLabel.textContent = `${thousands(d)} km`
    }
    points.push(p)
    $('.hudtop__score').textContent = `${thousands(points.reduce((a, b) => a + b, 0))} points`
    const inc = $<HTMLAnchorElement>('[data-incident]', card)
    const ds = (r as Played).src
    inc.href = `${BASE}?data=${ds}&incident=${encodeURIComponent(r.id)}`
    $<HTMLButtonElement>('[data-next]', card).textContent = idx + 1 < rounds.length ? 'Next round' : 'See your score'
    ask.hidden = true
    answer.hidden = false
    // the answer card is usually taller than the question: keep everything it talks about in view
    const refit = fitRig(r)
    if (Math.abs(refit.dist / flyTo.dist - 1) > 0.04 || Math.abs(refit.sy - flyTo.sy) > 0.02) flyToRig(refit, 1.1)
    answer.classList.remove('is-on')
    requestAnimationFrame(() => answer.classList.add('is-on'))
    $<HTMLButtonElement>('[data-next]', card).focus({ preventScroll: true })
    if (mode === 'daily' && daily && idx + 1 === rounds.length) {
      store.daily[daily.file.day] = { points: [...points] }
      save(store)
    }
  }

  const next = () => {
    if (phaseNow !== 'reveal') return
    if (idx + 1 < rounds.length) {
      idx++
      show(card, false)
      startRound()
    } else showResult()
  }

  const showResult = () => {
    clearRound()
    setPhase('result')
    show(card, false)
    hud.hidden = true
    flyToRig(introRig)
    const label = mode === 'daily' ? daily!.file.label : 'mixed days'
    $('.result__day').textContent = mode === 'daily' ? `Spot the spoof · ${label}` : 'Spot the spoof · practice'
    const total = points.reduce((a, b) => a + b, 0)
    $('[data-max]').textContent = thousands(rounds.length * MAX_POINTS)
    $('.result__rank').textContent = rank(total, rounds.length)
    const sq = $('.squares')
    sq.replaceChildren(
      ...points.map((p, i) => {
        const li = document.createElement('li')
        li.className = isHit(p) ? 'is-hit' : 'is-miss'
        li.style.setProperty('--i', String(i))
        li.innerHTML = `<span class="sr">Round ${i + 1}: </span>${thousands(p)}`
        return li
      }),
    )
    $('.result__copied').textContent = ''
    show(result, true)
    // count the total up
    const el = $('[data-total]')
    if (reduced.matches) el.textContent = thousands(total)
    else {
      const t0 = performance.now()
      const step = (t: number) => {
        const f = clamp((t - t0) / 1100, 0, 1)
        el.textContent = thousands(total * easeInOutCubic(f))
        if (f < 1) requestAnimationFrame(step)
      }
      requestAnimationFrame(step)
    }
    $<HTMLButtonElement>('[data-share]').focus({ preventScroll: true })
  }

  const share = async () => {
    const text = shareText(mode === 'daily' ? daily!.file.label : 'mixed days', points, SITE, mode === 'practice')
    const msg = $('.result__copied')
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) {
        await navigator.share({ text })
        return
      }
      await navigator.clipboard.writeText(text)
      msg.textContent = 'Copied. Paste it anywhere.'
    } catch {
      msg.textContent = text
    }
  }

  startBtn.addEventListener('click', () => startGame('daily'))
  for (const b of $$<HTMLButtonElement>('[data-practice]')) b.addEventListener('click', () => startGame('practice'))
  replayBtn.addEventListener('click', () => {
    now = 0
    playing = true
  })
  lockBtn.addEventListener('click', lockIn)
  $('[data-next]', card).addEventListener('click', next)
  $('[data-share]').addEventListener('click', () => void share())

  // ------------------------------------------------------------------------------- tapping the globe
  const v = new Vector3()
  const o = new Vector3()
  const pickGlobe = (x: number, y: number): [number, number] | null => {
    const cam = world.camera
    const rect = canvas.getBoundingClientRect()
    v.set(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1, 0.5).unproject(cam)
    o.copy(cam.position)
    v.sub(o).normalize()
    const b = o.dot(v)
    const c = o.lengthSq() - 1
    const disc = b * b - c
    if (disc < 0) return null
    const t = -b - Math.sqrt(disc)
    if (t < 0) return null
    const ll = vec3ToLatLon(o.addScaledVector(v, t))
    return [ll.lat, ll.lon]
  }
  let down: { x: number; y: number } | null = null
  canvas.addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY }))
  canvas.addEventListener('pointerup', (e) => {
    const r = rounds[idx]
    if (!down || phaseNow !== 'round' || r?.kind !== 'zone' || flyT < 1) return
    if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 10) return
    const g = pickGlobe(e.clientX, e.clientY)
    if (!g) return
    guess = g
    lockBtn.disabled = false
  })

  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const r = rounds[idx]
    if (phaseNow === 'round' && r?.kind === 'spoof') {
      const k = 'abcd'.indexOf(e.key.toLowerCase())
      const n = '1234'.indexOf(e.key)
      if (k >= 0 || n >= 0) {
        e.preventDefault()
        choose(Math.max(k, n))
      }
    } else if (phaseNow === 'round' && r?.kind === 'zone') {
      // keyboard play: the arrow keys move the pin, Enter locks it in
      const step = (unitsPerPx(rig) * 24) / DEG
      const dirs: Record<string, [number, number]> = { ArrowUp: [1, 0], ArrowDown: [-1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }
      const d = dirs[e.key]
      if (d) {
        e.preventDefault()
        const g = guess ?? [rig.lat, rig.lon]
        guess = [g[0] + d[0] * step, g[1] + (d[1] * step) / Math.cos(g[0] * DEG)]
        lockBtn.disabled = false
      } else if (e.key === 'Enter' && guess && document.activeElement !== lockBtn) {
        e.preventDefault()
        lockIn()
      }
    }
  })

  // ---------------------------------------------------------------------------------------- frame
  const proj = new Vector3()
  const place = (el: HTMLElement, lat: number, lon: number, r = 1.0016) => {
    latLonToVec3(lat, lon, r, proj).project(world.camera)
    const { w, h } = world.size
    const x = (proj.x * 0.5 + 0.5) * w
    const y = (-proj.y * 0.5 + 0.5) * h
    el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`
    el.hidden = false
    return [x, y] as const
  }
  const hudBox = { x0: 0, y0: 0, x1: 0, y1: 0, a: 0 }
  const avoid = { left: 0, right: 0, top: 0, bottom: 0, box: { x0: 0, y0: 0, x1: 0, y1: 0, a: 0 }, more: [hudBox] }

  let last = performance.now()
  const tick = (t: number) => {
    const dt = Math.min(0.1, (t - last) / 1000)
    last = t
    const { w, h } = world.size

    // camera: fly, then rest (with a slow drift on the intro and the result)
    if (flyT < 1) {
      flyT = Math.min(1, flyT + dt / flyDur)
      lerpRig(flyFrom, flyTo, easeInOutCubic(flyT), rig)
    } else if (phaseNow === 'intro' || phaseNow === 'result') {
      idle += reduced.matches ? 0 : dt
      rig = cloneRig(flyTo)
      rig.lon += Math.sin(idle * 0.06) * 5
      rig.lat += Math.sin(idle * 0.045) * 1.5
    }
    const r = rounds[idx]
    const inRound = (phaseNow === 'round' || phaseNow === 'reveal') && r

    if (inRound && r.kind === 'spoof') {
      if (phaseNow === 'round' && flyT >= 1 && !playing && now === 0) playing = true
      if (playing) {
        now += (dt * r.dur) / PLAY_S
        if (now >= r.dur) {
          now = r.dur
          playing = false
        }
      }
      if (reduced.matches && phaseNow === 'round' && flyT >= 1) now = r.dur
      clock.textContent = `${pkt(r.t0 + now * 1000)} PKT`
      revealT = phaseNow === 'reveal' ? Math.min(1, revealT + dt / 0.9) : 0
      const rv = smoothstep(0, 1, revealT)
      const arrived = phaseNow === 'reveal' ? 1 : smoothstep(0.7, 1, flyT)
      chips.length = 0
      r.tracks.forEach((tr, i) => {
        const isAns = i === r.answer
        const col = phaseNow === 'reveal' && isAns ? new Color().copy(NORMAL).lerp(RED, rv) : NORMAL
        const alpha = phaseNow === 'reveal' ? (isAns ? 1 : 1 - 0.6 * rv) : 1
        paths[i]?.set(now, alpha * arrived, col)
        const at = trackAt(tr, now)
        if (at && (flyT >= 1 || phaseNow === 'reveal')) {
          const [x, y] = place(tags[i], at[0], at[1])
          // the chip takes the first free side of its dot (up-right, up-left, down-right, down-left),
          // and only stacks upwards when all four are taken
          const cw = chipW[i]
          const sides: [number, number][] = [[0, 0], [-cw - 18, 0], [0, 38], [-cw - 18, 38]]
          for (let k = 1; k < 6; k++) sides.push([0, -27 * k])
          // ...and never off the screen's edge
          const inside = ([dx, dy]: [number, number]) => x + 9 + dx > 6 && x + 9 + dx + cw < w - 6 && y - 31 + dy > 56
          let best = sides.find(inside) ?? sides[0]
          for (const s of sides) {
            const box = [x + 9 + s[0], y - 31 + s[1], x + 9 + s[0] + cw, y - 7 + s[1]] as const
            if (inside(s) && !chips.some((c) => box[0] < c[2] + 3 && box[2] > c[0] - 3 && box[1] < c[3] + 2 && box[3] > c[1] - 2)) {
              best = s
              break
            }
          }
          chips.push([x + 9 + best[0], y - 31 + best[1], x + 9 + best[0] + cw, y - 7 + best[1]])
          tags[i].style.setProperty('--dx', `${best[0]}px`)
          tags[i].style.setProperty('--dy', `${best[1]}px`)
        } else tags[i].hidden = true
      })
      if (arc) {
        arc.set(reduced.matches ? 1 : smoothstep(0.1, 1, revealT), 1)
        const [jx] = place(jumpLabel, r.jump.to[0], r.jump.to[1])
        // the label sits right of the point, or left of it near the right edge
        jumpLabel.classList.toggle('is-left', jx > w - jumpLabel.offsetWidth - 24)
      }
    } else if (inRound && r.kind === 'zone') {
      if (flyT >= 0.7) showT = Math.min(1.7, showT + dt * (reduced.matches ? 10 : 1.2))
      field?.set(showT, 1)
      revealT = phaseNow === 'reveal' ? Math.min(1, revealT + dt / 0.9) : 0
      cells?.set(smoothstep(0, 1, revealT))
      if (guess) place(guessMark, guess[0], guess[1])
      if (phaseNow === 'reveal') {
        place(centreMark, r.centre[0], r.centre[1])
        centreMark.style.opacity = String(smoothstep(0.2, 0.8, revealT))
        if (arc) {
          arc.set(reduced.matches ? 1 : smoothstep(0.15, 1, revealT), 0.9)
          const mid = vec3ToLatLon(arc.mid)
          place(kmLabel, mid.lat, mid.lon, 1.002)
        }
      }
    }

    // keep the place names out from under the card
    const box = (phaseNow === 'round' || phaseNow === 'reveal' ? card : phaseNow === 'result' ? result : intro).getBoundingClientRect()
    Object.assign(avoid.box, { x0: box.left, y0: box.top, x1: box.right, y1: box.bottom, a: 1 })
    if (inRound) {
      const hb = hud.getBoundingClientRect()
      Object.assign(hudBox, { x0: hb.left, y0: hb.top, x1: hb.right, y1: hb.bottom, a: 1 })
    } else hudBox.a = 0
    applyRig(world.camera, rig, w, h)
    world.earth.update(world.camera.position)
    world.labels.update(world.camera, w, h, inRound ? 0.85 : 0.6, rig.dist, avoid)
    world.renderer.render(world.scene, world.camera)
    requestAnimationFrame(tick)
  }
  requestAnimationFrame((t) => {
    last = t
    tick(t)
  })

  window.addEventListener('resize', () => world.resize())
}

void boot()
