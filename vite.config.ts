import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      // The app asks before it changes version: a silent reload could interrupt a calculation
      registerType: 'prompt',
      manifest: {
        id: '/',
        name: 'GO SteelRoof & SteelTruss 3D FEM',
        short_name: 'GO SteelRoof',
        description: 'ออกแบบโครงหลังคาเหล็กและโครงถัก 3D FEM พร้อมรายการคำนวณและแบบก่อสร้าง',
        lang: 'th',
        start_url: '/',
        display: 'standalone',
        theme_color: '#0f172a',
        background_color: '#0f172a',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Every view and font, so the whole app works without a connection. woff2 alone covers the browsers we support.
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  build: {
    target: 'es2022',
  },
});
