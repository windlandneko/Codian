import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  build: {
    target: 'esnext',
    cssCodeSplit: false,
    rolldownOptions: {
      input: { main: 'ui/main.jsx', summary: 'ui/summary.js' },
      output: { entryFileNames: '[name].js', assetFileNames: '[name][extname]' },
    },
  },
})
