import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { themeHead } from '@521studios/access/theme-head'

// On staging CloudFront serves the app and /api/* from one address. Locally,
// /api is proxied there. Port 5175 is the one auth-service has registered.
export default defineConfig(({ mode }) => ({
  plugins: [react(), themeHead],
  server: {
    port: 5175,
    strictPort: true,
    proxy: {
      '/api': {
        target: loadEnv(mode, process.cwd(), '').VITE_API_PROXY || 'https://monsterlab.staging.521studios.com',
        changeOrigin: true,
      },
    },
  },
}))
