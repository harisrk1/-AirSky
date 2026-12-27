/** Formatting for people: Pakistan time (UTC+5), durations, numbers. */

const PKT_MS = 5 * 3600_000
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const pad = (n: number) => String(n).padStart(2, '0')

/** "23:05" in Pakistan time */
export function pktTime(ms: number): string {
  const d = new Date(ms + PKT_MS)
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
}

/** "18 Jun" in Pakistan time */
export function pktDay(ms: number): string {
  const d = new Date(ms + PKT_MS)
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`
}

/** "3 h 35 min", "45 min" */
export function duration(min: number): string {
  const m = Math.round(min)
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  const r = m % 60
  return r ? `${h} h ${r} min` : `${h} h`
}

export const thousands = (n: number) => Math.round(n).toLocaleString('en-US')

/** "Gulf of Oman" → "the Gulf of Oman"; country names stay bare ("over Iran", "over the UAE"). */
export function withArticle(area: string): string {
  if (/^(the |[A-Z]{2,4}$)/.test(area) && !/^(UAE|USA)$/.test(area)) return area
  if (/^(UAE|USA)$/.test(area) || /\b(Gulf|Sea|Ocean|Bay|Strait)\b/.test(area)) return `the ${area}`
  return area
}
