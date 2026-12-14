import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// HTTP services are proxied so the browser needs no CORS. WebSockets (9000, 9100) connect directly.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // The dashboard reuses pure modules from ../simulator, ../ai-agent and ../schemas.
    fs: { allow: ['..'] },
    proxy: {
      '/api/agent': { target: 'http://localhost:9200', rewrite: p => p.replace(/^\/api\/agent/, '') },
      '/api/medical': { target: 'http://localhost:9300', rewrite: p => p.replace(/^\/api\/medical/, '') },
      '/api/ops': { target: 'http://localhost:9400', rewrite: p => p.replace(/^\/api\/ops/, '') },
      '/api/sim': { target: 'http://localhost:9100', rewrite: p => p.replace(/^\/api\/sim/, '') },
    },
  },
  preview: {
    port: 5173,
    proxy: {
      '/api/agent': { target: 'http://localhost:9200', rewrite: p => p.replace(/^\/api\/agent/, '') },
      '/api/medical': { target: 'http://localhost:9300', rewrite: p => p.replace(/^\/api\/medical/, '') },
      '/api/ops': { target: 'http://localhost:9400', rewrite: p => p.replace(/^\/api\/ops/, '') },
      '/api/sim': { target: 'http://localhost:9100', rewrite: p => p.replace(/^\/api\/sim/, '') },
    },
  },
})
