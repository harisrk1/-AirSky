/**
 * Pure helpers about incidents and time, shared by the map, the alert feed,
 * the stats panel and the incident card (and unit-tested in incidents.test.ts).
 */
import type { Incident } from '../api/types'

/** Detectors run every 5 minutes, so an incident last seen < 10 min ago is still "active". */
export const ACTIVE_GRACE_MS = 10 * 60_000
/** How long a finished incident stays visible on the map after it ended. */
export const MAP_LINGER_MS = 30 * 60_000

/** Is the incident happening at time `t`? (Uses the timeline cursor, not the stored status.) */
export function isActiveAt(i: Incident, t: number | null): boolean {
  return t !== null && i.start <= t && i.end >= t - ACTIVE_GRACE_MS
}

/** Should the incident be drawn on the map at time `t`? (active, or ended in the last 30 min) */
export function isOnMapAt(i: Incident, t: number | null): boolean {
  return t !== null && i.start <= t && i.end >= t - MAP_LINGER_MS
}

/**
 * Status as of the moment being viewed. In replay the stored status is the final
 * one ("closed" at the end of the day), but at an earlier cursor it was open.
 */
export function statusAt(i: Incident, t: number | null): 'active' | 'ended' | 'future' {
  if (t === null) return i.status === 'open' ? 'active' : 'ended'
  if (i.start > t) return 'future'
  return isActiveAt(i, t) ? 'active' : 'ended'
}

/** Ids of incidents that are part of an "air & sea" confirmation (folded under it in the feed). */
export function linkedIds(incidents: Incident[]): Set<string> {
  const out = new Set<string>()
  for (const i of incidents) if (i.type === 'cross_domain') for (const r of i.related) out.add(r)
  return out
}

export type FeedFilter = 'all' | 'air' | 'sea' | 'cross'

/** Alert-feed contents: started by `t`, filtered, linked children folded in "all", newest first. */
export function feedAt(incidents: Incident[], t: number | null, filter: FeedFilter): Incident[] {
  const at = t ?? Infinity
  const linked = filter === 'all' ? linkedIds(incidents) : new Set<string>()
  return incidents
    .filter((i) => i.start <= at && !linked.has(i.id))
    .filter((i) =>
      filter === 'all' ? true : filter === 'cross' ? i.type === 'cross_domain' : i.domain === filter || i.domain === 'both',
    )
    .sort((a, b) => b.start - a.start)
}

/** Where to put the timeline when the user picks an incident that isn't visible at the cursor. */
export function jumpTarget(i: Incident, t: number | null): number | null {
  if (t !== null && isOnMapAt(i, t)) return null
  return Math.min(i.end, i.start + 15 * 60_000)
}
