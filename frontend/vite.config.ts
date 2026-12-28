import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

// The backend runs on :8000 during development. Vite forwards API and
// WebSocket calls to it so the browser only ever talks to one origin.
const backend = process.env.AIRSKY_BACKEND_URL ?? 'http://127.0.0.1:8000'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    host: true,
    proxy: {
      '/api': backend,
      '/health': backend,
      '/ws': { target: backend.replace(/^http/, 'ws'), ws: true },
    },
  },
  build: {
    // MapLibre + deck.gl are big; keep them in their own long-cacheable chunks.
    chunkSizeWarningLimit: 1300,
    rolldownOptions: {
      // three pages: the 2D map app, the 3D story at /3d/ and the game at /play/
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        globe: fileURLToPath(new URL('./3d/index.html', import.meta.url)),
        play: fileURLToPath(new URL('./play/index.html', import.meta.url)),
      },
      output: {
        advancedChunks: {
          groups: [
            { name: 'maplibre', test: /node_modules[\\/]maplibre-gl/ },
            { name: 'deckgl', test: /node_modules[\\/](@deck\.gl|@luma\.gl|@loaders\.gl|@math\.gl|h3-js)/ },
            { name: 'charts', test: /node_modules[\\/](recharts|d3-|victory)/ },
            { name: 'three', test: /node_modules[\\/]three[\\/]/ },
          ],
        },
      },
    },
  },
})
