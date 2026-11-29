import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// Dev: proxy /api to the API so the browser sees ONE origin (first-party SameSite=Strict cookies, no CORS).
export default defineConfig({ plugins: [react()], server: { port: 5173, proxy: { '/api': { target: 'http://localhost:4000', changeOrigin: false } } } });
