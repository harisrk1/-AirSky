import { describe, expect, it } from 'vitest'
import { lerpRig, type Rig } from './camera'
import { biggestJump, type GlobeFile, prepare, sampleTrack, searchTime } from './data'
import { duration, pktDay, pktTime, withArticle } from './format'
import { haversineKm, latLonToVec3, lerpAngle, vec3ToLatLon } from './geo'
import { fadeRanges, peakSpot, peakTime } from './story'

/** A tiny dataset: one aircraft flying east, with one spoofed report far to the north. */
function file(): GlobeFile {
  const t0 = Date.UTC(2025, 5, 17, 12, 0)
  return {
    v: 1, ds: 'real', t0, tu: 10_000, step: 300_000, n: 3, synthetic: false,
    facts: { aircraft: 1, positions: 5, episodes: 0, spoofing: 1, longest: null, jump: null },
    cells: ['a', 'b'], geo: [25_000, 57_000, 300, 225, 25_500, 57_500, 300, 225],
    jam: [
      { i: [0, 5, 1, 1], c: [1], n: [] },
      { i: [0, 6, 4, 2, 1, 8, 3, 1], c: [], n: [] },
      { i: [], c: [0, 1], n: [] },
    ],
    aircraft: [[
      'abc123', 'TEST1', 'A320', 0,
      // tu, lat*100, lon*100, FL, degraded
      [0, 2500, 5700, 350, 0, 6, 2500, 5710, 350, 0, 12, 3100, 6100, 350, 1, 18, 2500, 5730, 350, 1, 24, 2500, 5740, 350, 0],
    ]],
    ships: [],
    incidents: [],
  }
}

describe('globe maths', () => {
  it('turns lat/lon into a point on the unit sphere and back', () => {
    for (const [lat, lon] of [[0, 0], [25.3, 55.4], [-33.9, 151.2], [64, -21.9]]) {
      const v = latLonToVec3(lat, lon)
      expect(v.length()).toBeCloseTo(1, 9)
      const back = vec3ToLatLon(v)
      expect(back.lat).toBeCloseTo(lat, 6)
      expect(back.lon).toBeCloseTo(lon, 6)
    }
  })

  it('interpolates angles the short way round', () => {
    expect(lerpAngle(350, 10, 0.5)).toBeCloseTo(360, 6)
    expect(lerpAngle(10, 350, 0.5)).toBeCloseTo(0, 6)
    expect(lerpAngle(-170, 170, 0.5) % 360).toBeCloseTo(-180, 6)
  })

  it('zooms the camera in log space', () => {
    const a: Rig = { lat: 0, lon: 0, dist: 4, tilt: 0, heading: 0, sx: 0, sy: 0 }
    const b: Rig = { ...a, dist: 1 }
    expect(lerpRig(a, b, 0.5).dist).toBeCloseTo(2, 9)
  })

  it('measures distances on the Earth', () => {
    // Karachi to Dubai is about 1,180 km
    expect(haversineKm(24.86, 67.01, 25.2, 55.27)).toBeGreaterThan(1150)
    expect(haversineKm(24.86, 67.01, 25.2, 55.27)).toBeLessThan(1210)
  })
})

describe('tracks', () => {
  it('finds the last sample at or before a time', () => {
    const ts = new Float32Array([0, 6, 12, 18])
    expect(searchTime(ts, -1)).toBe(-1)
    expect(searchTime(ts, 0)).toBe(0)
    expect(searchTime(ts, 7)).toBe(1)
    expect(searchTime(ts, 99)).toBe(3)
  })

  it('marks an impossible step as a position jump', () => {
    const ds = prepare(file())
    const tr = ds.aircraft[0]
    expect([...tr.jump]).toEqual([0, 1, 1, 0, 0])
    expect(ds.cells[1]).toEqual({ lat: 25.5, lon: 57.5, bearing: 30, km: 22.5 })
  })

  it('glides between normal reports and holds across a jump', () => {
    const ds = prepare(file())
    const tr = ds.aircraft[0]
    const s = { lat: 0, lon: 0, alt: 0, flag: 0, alpha: 0 }
    sampleTrack(tr, 3, s)
    expect(s.lon).toBeCloseTo(57.05, 5)
    // between the last real report and the spoofed one, it stays put instead of flying north
    sampleTrack(tr, 10, s)
    expect(s.lat).toBeCloseTo(25, 5)
    expect(s.lon).toBeCloseTo(57.1, 5)
    sampleTrack(tr, 12, s)
    expect(s.lat).toBeCloseTo(31, 5)
    expect(s.flag).toBe(1)
    // long after the last report there is nothing to draw
    expect(sampleTrack(tr, 24 + 31, s)).toBeNull()
  })

  it('picks the leap out, or the jump that lands on a given spot', () => {
    const ds = prepare(file())
    const tr = ds.aircraft[0]
    const out = biggestJump(ds, tr, ds.start, ds.end)!
    expect(out.from).toEqual([25, expect.closeTo(57.1, 5)])
    expect(out.to[0]).toBeCloseTo(31, 5)
    const back = biggestJump(ds, tr, ds.start, ds.end, [25, 57.3])!
    expect(back.to[1]).toBeCloseTo(57.3, 5)
  })

  it('finds the busiest moment', () => {
    const ds = prepare(file())
    expect(peakTime(ds)).toBe(ds.file.t0 + 300_000)
  })

  it('finds the hottest cell at the busiest moment', () => {
    const ds = prepare(file())
    const p = peakSpot(ds)
    expect(p.t).toBe(ds.file.t0 + 300_000)
    // cell 0 has 4 degraded aircraft in that frame, cell 1 has 3
    expect(p.lat).toBeCloseTo(25, 5)
    expect(p.lon).toBeCloseTo(57, 5)
  })
})

describe('formatting', () => {
  it('shows Pakistan time', () => {
    const t = Date.UTC(2025, 5, 17, 20, 58)
    expect(pktTime(t)).toBe('01:58')
    expect(pktDay(t)).toBe('18 Jun')
  })

  it('reads durations like a person', () => {
    expect(duration(45)).toBe('45 min')
    expect(duration(210)).toBe('3 h 30 min')
    expect(duration(120)).toBe('2 h')
  })

  it('puts "the" before seas, not countries', () => {
    expect(withArticle('Gulf of Oman')).toBe('the Gulf of Oman')
    expect(withArticle('Arabian Sea')).toBe('the Arabian Sea')
    expect(withArticle('UAE')).toBe('the UAE')
    expect(withArticle('Iran')).toBe('Iran')
  })
})

describe('chapter word fades', () => {
  // a 220vh chapter on a 1000×640 screen, headline resting 170px into its 640px sticky copy
  const g = { H: 1408, rest: 170, copyH: 640, vh: 640, barBottom: 52, fIn: 128, fOut: 192, first: false, last: false }

  it('is fully faded out 4px before the headline meets the bar', () => {
    const r = fadeRanges(g)
    // along the cover range, position c puts the chapter's bottom at vh + H - c; the copy is pinned
    // until that bottom reaches copyH, then the headline sits at (bottom - copyH) + rest
    const headlineAt = (c: number) => Math.min(g.rest, g.vh + g.H - c - g.copyH + g.rest)
    expect(headlineAt(r.o1)).toBeCloseTo(g.barBottom + 4)
    expect(r.o1 - r.o0).toBeCloseTo(g.fOut)
  })

  it('fades in as the headline rises over the bottom edge', () => {
    const r = fadeRanges(g)
    // entering, the chapter's top is at vh - c, so the headline is at vh - c + rest
    expect(g.vh - r.i0 + g.rest).toBe(g.vh)
    expect(r.i1 - r.i0).toBe(g.fIn)
  })

  it('lets the hero leave early and keeps the last chapter up', () => {
    const hero = fadeRanges({ ...g, first: true })
    expect(hero.o1).toBeLessThanOrEqual(0.6 * g.H + g.vh / 2)
    const end = fadeRanges({ ...g, last: true })
    expect(end.o0).toBeGreaterThan(1e5)
    expect(end.o1).toBeGreaterThan(end.o0)
  })
})
