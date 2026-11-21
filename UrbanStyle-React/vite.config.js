import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': 'http://localhost:8081',
      '/uploads': 'http://localhost:8081',
      '/catalogo-images': 'http://localhost:8081'
    }
  }
})

