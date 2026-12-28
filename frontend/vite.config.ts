import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [vue(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  build: {
    // Laravel serves the build from the root, on the same origin as the API.
    outDir: '../backend/public',
    // The folder also holds Laravel's index.php: `npm run clean` removes old assets.
    emptyOutDir: false,
    // Oldest supported iPadOS.
    target: 'safari16.4',
  },
  test: {
    include: ['src/**/*.test.ts'],
  },
})
