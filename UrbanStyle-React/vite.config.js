import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev
// Las rutas /api y /uploads van al backend de Spring Boot (UrbanStyle-BackEnd).
// Las imágenes del catálogo (/catalogo-images) se sirven desde public/catalogo-images.
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': 'http://localhost:8081',
      '/uploads': 'http://localhost:8081'
    }
  }
})
