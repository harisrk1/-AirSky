import { Route, Routes } from 'react-router-dom'
import AboutPage from './pages/AboutPage'
import BriefPage from './pages/BriefPage'
import MapPage from './pages/MapPage'

export default function App() {
  return (
    <Routes>
      <Route path="/brief" element={<BriefPage />} />
      <Route path="/about" element={<AboutPage />} />
      <Route path="*" element={<MapPage />} />
    </Routes>
  )
}
