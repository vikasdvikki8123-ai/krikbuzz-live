import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'Krikbuzz Live — AI Match Centre',
        short_name: 'Krikbuzz Live',
        description: 'Real-time cricket scorecard, over predictions, fan chat, and grounded AI assistant',
        theme_color: '#064e3b',
        background_color: '#020617',
        display: 'standalone',
        icons: [
          {
            src: '/vite.svg',
            sizes: '192x192',
            type: 'image/svg+xml'
          }
        ]
      }
    })
  ]
});