import { describe, expect, it } from 'vitest'
import type { Incident } from '../api/types'
import { feedAt, isActiveAt, isOnMapAt, jumpTarget, linkedIds, statusAt } from './incidents'

const MIN = 60_000
const T = Date.UTC(2025, 5, 17, 12, 0)

function inc(id: string, over: Partial<Incident> = {}): Incident {
  return {
    id, type: 'jamming', type_label: '', domain: 'air', status: 'closed', start: T, end: T + 60 * MIN,
    updated: T, lat: 25, lon: 57, h3_cell: '', confidence: 0.8, title: id, summary: '', reasons: [],
    entities: [], cells: [], related: [], details: {}, synthetic: false, ...over,
  }
}

describe('isActiveAt / isOnMapAt', () => {
  const i = inc('a')
  it('is active inside its span and for a short grace period after', () => {
    expect(isActiveAt(i, T - MIN)).toBe(false)
    expect(isActiveAt(i, T + 30 * MIN)).toBe(true)
    expect(isActiveAt(i, T + 69 * MIN)).toBe(true) // last seen 9 min ago
    expect(isActiveAt(i, T + 71 * MIN)).toBe(false)
    expect(isActiveAt(i, null)).toBe(false)
  })
  it('lingers on the map for 30 minutes after it ends', () => {
    expect(isOnMapAt(i, T + 85 * MIN)).toBe(true)
    expect(isOnMapAt(i, T + 95 * MIN)).toBe(false)
  })
})

describe('statusAt', () => {
  it('uses the cursor, not the stored final status (replay)', () => {
    const closed = inc('c', { status: 'closed' })
    expect(statusAt(closed, T + 10 * MIN)).toBe('active')
    expect(statusAt(closed, T - 10 * MIN)).toBe('future')
    expect(statusAt(closed, T + 3 * 60 * MIN)).toBe('ended')
  })
  it('falls back to the stored status without a cursor', () => {
    expect(statusAt(inc('o', { status: 'open' }), null)).toBe('active')
  })
})

describe('feedAt', () => {
  const air = inc('air', { start: T })
  const sea = inc('sea', { type: 'spoof_sea', domain: 'sea', start: T + 5 * MIN })
  const cross = inc('x', { type: 'cross_domain', domain: 'both', start: T + 10 * MIN, related: ['air', 'sea'] })
  const later = inc('later', { start: T + 120 * MIN })
  const all = [air, sea, cross, later]

  it('folds incidents linked to an air+sea confirmation under it', () => {
    expect([...linkedIds(all)].sort()).toEqual(['air', 'sea'])
    expect(feedAt(all, T + 60 * MIN, 'all').map((i) => i.id)).toEqual(['x'])
  })
  it('shows linked incidents again when filtering by domain', () => {
    expect(feedAt(all, T + 60 * MIN, 'sea').map((i) => i.id)).toEqual(['x', 'sea'])
    expect(feedAt(all, T + 60 * MIN, 'cross').map((i) => i.id)).toEqual(['x'])
  })
  it('only lists incidents that have started by the cursor, newest first', () => {
    expect(feedAt(all, null, 'air').map((i) => i.id)).toEqual(['later', 'x', 'air'])
    expect(feedAt(all, T + 2 * MIN, 'air').map((i) => i.id)).toEqual(['air'])
  })
})

describe('jumpTarget', () => {
  it('does not move the timeline when the incident is already visible', () => {
    expect(jumpTarget(inc('a'), T + 20 * MIN)).toBeNull()
  })
  it('jumps 15 minutes into an incident that is not visible', () => {
    expect(jumpTarget(inc('a'), T - 5 * 60 * MIN)).toBe(T + 15 * MIN)
    expect(jumpTarget(inc('short', { end: T + 5 * MIN }), null)).toBe(T + 5 * MIN)
  })
})
