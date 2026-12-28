import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [
    vue(),
    tailwindcss(),
    VitePWA({
      // src/update.ts registers the worker and proposes new versions; public/sw-consent.js refuses them until approved.
      registerType: 'prompt',
      injectRegister: false,
      // Many servers, Herd included, do not know the .webmanifest type.
      manifestFilename: 'manifest.json',
      manifest: {
        id: '/',
        name: 'Comanda',
        short_name: 'Comanda',
        description: 'Cassa e preparazione degli ordini di uno stand',
        lang: 'it',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'landscape',
        background_color: '#ffffff',
        theme_color: '#ffffff',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      includeManifestIcons: false,
      workbox: {
        // Only our output: the folder also holds Laravel's files. The plugin adds the manifest.
        globPatterns: ['index.html', 'assets/**/*', 'icons/**/*'],
        inlineWorkboxRuntime: true,
        importScripts: ['/sw-consent.js'],
        // Without it the page of the very first visit is not controlled, and its resources would not come from the device.
        clientsClaim: true,
        navigateFallback: '/index.html',
        // As in backend/routes/web.php: the API, Sanctum, Laravel's health check and files are never the app shell.
        navigateFallbackDenylist: [/^\/(?:api|sanctum|up)(?:[/?]|$)/, /^[^?]*\.[^/?]+(?:\?|$)/],
      },
    }),
  ],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  build: {
    // Laravel serves the build from the root, on the same origin as the API.
    outDir: '../backend/public',
    // The folder also holds Laravel's index.php: `npm run clean` removes the old files.
    emptyOutDir: false,
    // Oldest supported iPadOS.
    target: 'safari16.4',
  },
  test: {
    include: ['src/**/*.test.ts'],
  },
})
