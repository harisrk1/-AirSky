import { describe, expect, it } from 'vitest'
import { fmtAgo, fmtAlt, fmtDate, fmtDuration, fmtPct, fmtTime, fmtUtc, num } from './format'
import { hexToRgba } from './theme'

// 17 June 2025 12:34 UTC = 17:34 in Pakistan (UTC+5, no daylight saving)
const T = Date.UTC(2025, 5, 17, 12, 34, 56)

describe('time formatting (Pakistan time in the UI, UTC in the data)', () => {
  it('shows PKT = UTC+5', () => {
    expect(fmtTime(T)).toBe('17:34')
    expect(fmtUtc(T)).toBe('12:34Z')
  })
  it('rolls the date over at PKT midnight, not UTC midnight', () => {
    const lateUtc = Date.UTC(2025, 5, 17, 20, 0) // 01:00 PKT on the 18th
    expect(fmtDate(lateUtc)).toBe('18 Jun')
  })
})

describe('durations and ages', () => {
  it('formats durations', () => {
    expect(fmtDuration(20_000)).toBe('<1 min')
    expect(fmtDuration(45 * 60_000)).toBe('45 min')
    expect(fmtDuration(60 * 60_000)).toBe('1 h')
    expect(fmtDuration(95 * 60_000)).toBe('1 h 35 min')
  })
  it('formats "ago"', () => {
    expect(fmtAgo(T - 30_000, T)).toBe('30s ago')
    expect(fmtAgo(T - 5 * 60_000, T)).toBe('5 min ago')
    expect(fmtAgo(T + 5000, T)).toBe('0s ago')
  })
})

describe('numbers', () => {
  it('formats altitudes as flight levels above 10,000 ft', () => {
    expect(fmtAlt(35000)).toBe('FL350')
    expect(fmtAlt(8500)).toBe('8,500 ft')
    expect(fmtAlt(0, true)).toBe('ground')
    expect(fmtAlt(null)).toBe('—')
  })
  it('handles missing values', () => {
    expect(num(null)).toBe('—')
    expect(num(Number.NaN)).toBe('—')
    expect(num(12.345, 1, ' kn')).toBe('12.3 kn')
    expect(fmtPct(0.236)).toBe('24%')
  })
  it('converts theme colours for deck.gl', () => {
    expect(hexToRgba('#e879f9', 128)).toEqual([232, 121, 249, 128])
  })
})
