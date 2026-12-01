/**
 * Thin typed wrapper around the AIRSKY REST API.
 *
 * In development Vite proxies `/api` to the backend; in production the
 * frontend can be hosted elsewhere and point at the API with VITE_API_BASE.
 */
import { DEMO, demoGet } from './demo'

export const API_BASE: string = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, '') ?? ''

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export async function getJSON<T>(path: string, params?: Record<string, string | number | boolean | undefined>, signal?: AbortSignal): Promise<T> {
  if (DEMO) return (await demoGet(path, params)) as T
  const url = new URL(`${API_BASE}${path}`, window.location.origin)
  for (const [k, v] of Object.entries(params ?? {})) {
    if (v !== undefined && v !== '') url.searchParams.set(k, String(v))
  }
  const res = await fetch(url.toString(), { signal })
  if (!res.ok) throw new ApiError(`${res.status} ${res.statusText} for ${path}`, res.status)
  return (await res.json()) as T
}

/** WebSocket URL for live updates (same host as the API). */
export function wsUrl(path: string): string {
  const base = API_BASE || window.location.origin
  return base.replace(/^http/, 'ws') + path
}
