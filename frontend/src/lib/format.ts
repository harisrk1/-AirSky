/** Formatting helpers. The UI shows Pakistan Standard Time (UTC+5); the API speaks UTC epoch ms. */

export const TZ = 'Asia/Karachi'
export const TZ_LABEL = 'PKT'

const timeFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false })
const timeSecFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZ,
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
})
const dateFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: 'short' })
const dateYearFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric' })
const utcFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', hour: '2-digit', minute: '2-digit', hour12: false })

export const fmtTime = (ms: number) => timeFmt.format(ms)
export const fmtTimeSec = (ms: number) => timeSecFmt.format(ms)
export const fmtDate = (ms: number) => dateFmt.format(ms)
export const fmtDateYear = (ms: number) => dateYearFmt.format(ms)
export const fmtDateTime = (ms: number) => `${dateFmt.format(ms)} ${timeFmt.format(ms)}`
export const fmtUtc = (ms: number) => `${utcFmt.format(ms)}Z`

export function fmtDuration(ms: number): string {
  const m = Math.round(ms / 60000)
  if (m < 1) return '<1 min'
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  const r = m % 60
  return r ? `${h} h ${r} min` : `${h} h`
}

export function fmtAgo(ms: number, now: number): string {
  const s = Math.max(0, Math.round((now - ms) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return `${Math.round(s / 86400)} d ago`
}

export const fmtPct = (x: number) => `${Math.round(x * 100)}%`

export function fmtAlt(ft: number | null | undefined, ground = false): string {
  if (ground) return 'ground'
  if (ft === null || ft === undefined) return '—'
  return ft >= 10000 ? `FL${Math.round(ft / 100)}` : `${ft.toLocaleString()} ft`
}

export const num = (v: number | null | undefined, digits = 0, unit = '') =>
  v === null || v === undefined || Number.isNaN(v) ? '—' : `${v.toFixed(digits)}${unit}`
