import { describe, expect, it } from 'vitest'
import { fovFor } from '../globe/camera'
import { DEG } from '../globe/geo'
import {
  explain, frame, type GameFile, isHit, practiceSet, rank, shareText, type SpoofRound, trackAt, type ZoneRound, zonePoints,
} from './game'

const spoof = (id: string, nm: number): SpoofRound => ({
  kind: 'spoof',
  id,
  t0: Date.UTC(2026, 11, 27, 21, 0),
  dur: 840,
  answer: 1,
  tracks: [
    { id: 'a1', cs: 'AAA1', type: '', note: 'gap', p: [[0, 25, 55, 350, 0]], gap: 6, turn: 3 },
    { id: 'b2', cs: 'BBB2', type: '', note: 'spoof', p: [[0, 25, 56, 350, 0]] },
    { id: 'c3', cs: 'CCC3', type: '', note: 'turn', p: [[0, 26, 55, 350, 0]], gap: 0.5, turn: 95 },
    { id: 'd4', cs: 'DDD4', type: '', note: 'normal', p: [[0, 26, 56, 350, 0]], gap: 0.5, turn: 4 },
  ],
  jump: { at: 540, from: [25, 56], to: [25, 50], nm, s: 49, kt: 27209 },
  title: 'Impossible jump',
})
const zone = (id: string): ZoneRound => ({
  kind: 'zone',
  id,
  t: Date.UTC(2026, 11, 27, 21, 15),
  area: 'Persian Gulf',
  centre: [25.1, 56.2],
  aircraft: [[25, 56, 1]],
  cells: [],
  degraded: 50,
  min: 285,
  title: 'GPS interference',
})

describe('the game', () => {
  it('scores a zone guess by distance: full marks on the spot, half at about 100 km', () => {
    expect(zonePoints(0)).toBe(1000)
    expect(zonePoints(104)).toBeGreaterThanOrEqual(495)
    expect(zonePoints(104)).toBeLessThanOrEqual(505)
    expect(zonePoints(1500)).toBe(0)
    expect(isHit(zonePoints(50))).toBe(true)
    expect(isHit(zonePoints(300))).toBe(false)
  })

  it('ranks a day from its total', () => {
    expect(rank(5000, 5)).toBe('Spoof hunter')
    expect(rank(3600, 5)).toBe('Analyst')
    expect(rank(2300, 5)).toBe('Watch officer')
    expect(rank(200, 5)).toBe('Trainee')
  })

  it('writes a share line with squares and no emoji', () => {
    const t = shareText('27 Dec 2026', [1000, 130, 0, 600, 1000], 'https://example.org/play/')
    expect(t).toContain('■□□■■')
    expect(t).toContain('2,730 / 5,000')
    expect(t).toContain('https://example.org/play/')
    expect(/\p{Extended_Pictographic}/u.test(t)).toBe(false)
    expect(shareText('mixed days', [0], 'u', true)).toContain('practice')
  })

  it('frames the points: a wider spread means a farther camera, a narrow screen too', () => {
    const near = frame([[25, 55], [25.5, 55.5]], 16 / 10)
    const far = frame([[20, 50], [28, 62]], 16 / 10)
    expect(far.dist).toBeGreaterThan(near.dist)
    expect(near.lat).toBeCloseTo(25.25)
    expect(near.lon).toBeCloseTo(55.25)
    // on a tall phone the east-west spread still fits in the free part of the width
    const aspect = 9 / 19
    const r = frame([[20, 50], [28, 62]], aspect, { h: 0.4, w: 0.76, y: -0.17 })
    const width = 2 * r.dist * Math.tan((fovFor(aspect) / 2) * DEG) * aspect
    expect(width * 0.76).toBeGreaterThanOrEqual(12 * DEG * Math.cos(24 * DEG) - 1e-9)
  })

  it('finds where an aircraft is, holding still over a coverage gap', () => {
    const tr = { id: 'x', cs: 'X', type: '', note: 'normal' as const, p: [[0, 10, 50, 300, 0], [60, 11, 51, 300, 0], [600, 20, 60, 300, 0]] }
    expect(trackAt(tr, -5)).toBeNull()
    expect(trackAt(tr, 30)).toEqual([10.5, 50.5])
    expect(trackAt(tr, 300)).toEqual([11, 51]) // 540 s without data: no made-up path
    expect(trackAt(tr, 900)).toEqual([20, 60])
  })

  it('explains the answer and every decoy', () => {
    const e = explain(spoof('s1', 369))
    expect(e.answer).toContain('BBB2')
    expect(e.answer).toContain('369 nm')
    expect(e.notes).toHaveLength(2) // the gap and the turn; a normal flight needs no note
  })

  it('deals a practice set of five, two zones between the spoofs, never today’s rounds', () => {
    const file: GameFile = {
      v: 1,
      day: '2026-12-27',
      label: '27 Dec 2026',
      rounds: [spoof('s1', 400), spoof('s2', 200), spoof('s3', 100), spoof('s4', 50), spoof('s5', 30), zone('z1'), zone('z2'), zone('z3')],
      daily: [0, 5],
    }
    const set = practiceSet([file], new Set(['s1', 'z1']), 42)
    expect(set.map((r) => r.kind)).toEqual(['spoof', 'zone', 'spoof', 'zone', 'spoof'])
    expect(set.some((r) => r.id === 's1' || r.id === 'z1')).toBe(false)
    const nms = set.filter((r): r is SpoofRound => r.kind === 'spoof').map((r) => r.jump.nm)
    expect(nms).toEqual([...nms].sort((a, b) => b - a))
    expect(practiceSet([file], new Set(), 42).map((r) => r.id)).toEqual(practiceSet([file], new Set(), 42).map((r) => r.id))
  })
})
