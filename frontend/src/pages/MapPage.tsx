import { useEffect, useState } from 'react'
import { getJSON } from '../api/client'
import type { Health } from '../api/types'
import MapView from '../components/MapView'

/** Phase 0: an empty dark map of the focus region plus a health indicator. */
export default function MapPage() {
  const [health, setHealth] = useState<Health | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    getJSON<Health>('/health')
      .then(setHealth)
      .catch(() => setError(true))
  }, [])

  return (
    <div className="relative h-full w-full overflow-hidden">
      <MapView layers={[]} />
      <header className="panel scanlines absolute left-3 top-3 flex items-center gap-3 px-4 py-2">
        <span className="font-mono text-lg font-bold tracking-[0.3em] text-sky">AIRSKY</span>
        <span className="label">sky · sea · awareness</span>
        <span className={`font-mono text-xs ${health ? 'text-sea' : error ? 'text-danger' : 'text-slate-500'}`}>
          {health ? `API ${health.status.toUpperCase()} · ${health.mode.toUpperCase()}` : error ? 'API OFFLINE' : 'connecting…'}
        </span>
      </header>
    </div>
  )
}
