import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Cross-origin isolation lets the Kokoro voice (WebAssembly) use several threads. nginx.conf sends the same.
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
}

export default defineConfig({
  plugins: [react()],
  worker: { format: 'es' },
  // Only the worker imports it; found late, it would make the dev server reload the page.
  optimizeDeps: { include: ['kokoro-js'] },
  preview: { headers: isolation },
  server: {
    headers: isolation,
    host: '0.0.0.0',
    port: 3000,
    // HMR WebSocket must advertise the host the browser connects to, not 0.0.0.0
    hmr: { host: 'localhost', port: 3000 },
    // Polling is required for bind-mounted volumes on Mac/Windows Docker
    watch: { usePolling: true, interval: 500 },
    proxy: {
      '/api': { target: 'http://backend:8000', changeOrigin: true },
    },
  },
})
