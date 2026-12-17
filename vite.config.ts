import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  publicDir: 'dist',
  build: {
    outDir: 'build',
    // Stable URL for the offline cache in notifications-worker.js.
    rolldownOptions: { output: { entryFileNames: 'app.js' } },
  },
})
