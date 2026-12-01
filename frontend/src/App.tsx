import { Suspense, lazy } from 'react'
import { Route, Routes } from 'react-router-dom'
import MapPage from './pages/MapPage'

// The brief and About pages are loaded only when visited, keeping the map's first load small.
const BriefPage = lazy(() => import('./pages/BriefPage'))
const AboutPage = lazy(() => import('./pages/AboutPage'))

function Loading() {
  return <div className="flex h-full items-center justify-center font-mono text-xs text-slate-500">loading…</div>
}

export default function App() {
  return (
    <Suspense fallback={<Loading />}>
      <Routes>
        <Route path="/brief" element={<BriefPage />} />
        <Route path="/about" element={<AboutPage />} />
        <Route path="*" element={<MapPage />} />
      </Routes>
    </Suspense>
  )
}
