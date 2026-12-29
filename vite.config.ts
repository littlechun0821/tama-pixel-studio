import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Use relative base './' so GitHub Pages subpath hosting (https://<user>.github.io/<repo>/)
// and local preview both resolve assets, manifest, and service worker cleanly.
export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
  },
  build: {
    target: 'es2022',
    sourcemap: true,
  },
});
