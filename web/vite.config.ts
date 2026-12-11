import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    // Offline app shell + the file-reading worker, built to /sw.js (src/pwa/sw.ts -> src/sw/app-sw.ts).
    // The page registers it itself (src/pwa/register.ts) so a new version waits for the member's Reload.
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src/pwa',
      filename: 'sw.ts',
      registerType: 'prompt',
      injectRegister: false,
      manifest: {
        name: 'Vault',
        short_name: 'Vault',
        description: 'Private files for family and friends, locked on your own device.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        // The manifest cannot follow the theme: the installed app starts on the dark ground (tokens `bg`).
        background_color: '#070809',
        theme_color: '#070809',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
      injectManifest: {
        // Small files only: the heavy viewers (PDF.js, HEIC, video) stay lazy network chunks. The size filter is a
        // transform (not the plugin's own limit), because that limit makes the build fail instead of skipping.
        // The self-hosted fonts (woff2) are small and precached, so text keeps its look offline.
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest,woff2}'],
        maximumFileSizeToCacheInBytes: 64 * 1024 * 1024,
        manifestTransforms: [
          async (entries) => ({ manifest: entries.filter((e) => e.size <= 1024 * 1024), warnings: [] }),
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:8091' } },
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2023' },
  test: { testTimeout: 15000, globals: true, environment: 'jsdom', include: ['src/**/*.test.{ts,tsx}'], setupFiles: ['src/test-setup.ts'] },
})
