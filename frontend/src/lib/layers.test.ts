import { latLngToCell } from 'h3-js'
import { describe, expect, it } from 'vitest'
import type { JamCell } from '../api/types'
import { noDataCells, regionCells } from './layers'

describe('regionCells', () => {
  it('covers the whole focus box with resolution-4 hexagons', () => {
    const cells = regionCells(
      [
        [45, 5],
        [80, 40],
      ],
      4,
    )
    expect(cells.length).toBeGreaterThan(8000)
    expect(cells).toContain(latLngToCell(25.0, 62.3, 4)) // Gwadar
  })
})

describe('noDataCells — never show "unknown" as "clear"', () => {
  it('splits the grid into sparse (few aircraft) and unobserved (none) cells', () => {
    const a = latLngToCell(25.2, 57.5, 4)
    const b = latLngToCell(22.0, 63.0, 4)
    const c = latLngToCell(19.0, 66.0, 4)
    const cells: JamCell[] = [
      { h3: a, total: 9, degraded: 4, ratio: 0.44, level: 'high' },
      { h3: b, total: 2, degraded: 0, ratio: 0, level: 'no_data' },
    ]
    const out = noDataCells(cells, [a, b, c])
    expect(out.sparse).toEqual([b])
    expect(out.unobserved).toEqual([c]) // nobody flew there → hatched, not transparent
  })
})
